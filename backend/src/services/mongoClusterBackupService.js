import cron from 'node-cron';
import mongoose from 'mongoose';

const DEFAULT_CRON = '0 * * * *'; // Every hour at minute 0
const DEFAULT_KEEP_SNAPSHOTS = 2; // Live mirror + 2 rolling hourly snapshots (safe for M0 500-collection limit)
const SNAPSHOT_DB_PREFIX = 'glx_erp_snap_';

let isBackupRunning = false;
let cronTask = null;

/**
 * Format a Date in Asia/Colombo timezone as YYYYMMDD_HH for hourly snapshot DB names.
 */
const getColomboHourStamp = (date = new Date()) => {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Colombo',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        hour12: false,
    }).formatToParts(date);

    const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
    const hour = map.hour === '24' ? '00' : map.hour;
    return `${map.year}${map.month}${map.day}_${hour}`;
};

/**
 * Copy all non-system collections from sourceDb to targetDb on the backup cluster.
 * Reads source first before clearing target so a read error never wipes backup data.
 */
const mirrorDatabase = async (sourceDb, targetDb) => {
    const collections = await sourceDb.listCollections().toArray();
    const userCollections = collections.filter((c) => !c.name.startsWith('system.'));

    let totalDocs = 0;
    let syncedCollections = 0;

    for (const colInfo of userCollections) {
        const colName = colInfo.name;
        const docs = await sourceDb.collection(colName).find({}).toArray();

        const targetCol = targetDb.collection(colName);
        await targetCol.deleteMany({});

        if (docs.length > 0) {
            // Insert in chunks of 1000 to stay well within BSON batch limits
            const CHUNK_SIZE = 1000;
            for (let i = 0; i < docs.length; i += CHUNK_SIZE) {
                const chunk = docs.slice(i, i + CHUNK_SIZE);
                await targetCol.insertMany(chunk, { ordered: false });
            }
            totalDocs += docs.length;
        }
        syncedCollections++;
    }

    return { syncedCollections, totalDocs };
};

/**
 * Prune old hourly snapshot databases on the backup cluster beyond `keepCount`.
 */
const pruneOldSnapshots = async (backupConn, keepCount) => {
    try {
        const adminDb = backupConn.db.admin();
        const { databases } = await adminDb.listDatabases();
        const snapDbs = databases
            .map((d) => d.name)
            .filter((name) => name.startsWith(SNAPSHOT_DB_PREFIX))
            .sort()
            .reverse(); // Newest first

        const toDrop = snapDbs.slice(keepCount);
        for (const dbName of toDrop) {
            await backupConn.useDb(dbName).db.dropDatabase();
            console.log(`🧹 [MongoBackup] Dropped old snapshot DB: ${dbName}`);
        }
    } catch (err) {
        console.warn('⚠️ [MongoBackup] Snapshot cleanup warning:', err.message);
    }
};

/**
 * Run a full backup from the primary MongoDB database to the secondary backup cluster.
 */
export const runMongoClusterBackup = async () => {
    const backupUri = process.env.MONGO_BACKUP_URI;
    if (!backupUri) {
        return { skipped: true, reason: 'MONGO_BACKUP_URI not configured' };
    }

    if (isBackupRunning) {
        console.log('⏳ [MongoBackup] Previous backup still running, skipping this cycle.');
        return { skipped: true, reason: 'already_running' };
    }

    isBackupRunning = true;
    const startedAt = Date.now();
    let ownMainConn = null;
    let backupConn = null;

    try {
        let sourceDb = mongoose.connection?.readyState === 1 ? mongoose.connection.db : null;
        if (!sourceDb) {
            ownMainConn = await mongoose.createConnection(process.env.MONGO_URI, {
                serverSelectionTimeoutMS: 15000,
            }).asPromise();
            sourceDb = ownMainConn.db;
        }

        backupConn = await mongoose.createConnection(backupUri, {
            serverSelectionTimeoutMS: 15000,
        }).asPromise();

        // 1. Sync Live Mirror (`glx_erp`)
        const liveTargetDb = backupConn.db;
        const { syncedCollections, totalDocs } = await mirrorDatabase(sourceDb, liveTargetDb);

        // 2. Sync Rolling Hourly Snapshot (`glx_erp_snap_YYYYMMDD_HH`)
        const keepSnapshots = Number.isFinite(Number(process.env.MONGO_BACKUP_KEEP_SNAPSHOTS))
            ? Math.max(0, Number(process.env.MONGO_BACKUP_KEEP_SNAPSHOTS))
            : DEFAULT_KEEP_SNAPSHOTS;

        let snapshotDbName = null;
        if (keepSnapshots > 0) {
            snapshotDbName = `${SNAPSHOT_DB_PREFIX}${getColomboHourStamp()}`;
            const snapTargetDb = backupConn.useDb(snapshotDbName).db;
            await mirrorDatabase(sourceDb, snapTargetDb);
            await pruneOldSnapshots(backupConn, keepSnapshots);
        }

        const durationMs = Date.now() - startedAt;

        // 3. Record backup audit log in backup cluster (`glx_erp_backup_logs.runs`)
        await backupConn.useDb('glx_erp_backup_logs').db.collection('runs').insertOne({
            timestamp: new Date(),
            sourceDb: sourceDb.databaseName,
            targetLiveDb: liveTargetDb.databaseName,
            snapshotDb: snapshotDbName,
            syncedCollections,
            totalDocs,
            durationMs,
            status: 'success',
        });

        console.log(
            `✅ [MongoBackup] Synced ${syncedCollections} collections (${totalDocs} docs) to backup cluster in ${(durationMs / 1000).toFixed(2)}s` +
            (snapshotDbName ? ` [Snapshot: ${snapshotDbName}]` : '')
        );

        return {
            success: true,
            syncedCollections,
            totalDocs,
            snapshotDb: snapshotDbName,
            durationMs,
        };
    } catch (error) {
        console.error('❌ [MongoBackup] Backup failed:', error.message);
        return { success: false, error: error.message };
    } finally {
        if (backupConn) await backupConn.close().catch(() => {});
        if (ownMainConn) await ownMainConn.close().catch(() => {});
        isBackupRunning = false;
    }
};

/**
 * Initialise the hourly MongoDB cluster backup scheduler.
 */
export const initMongoClusterBackup = () => {
    if (!process.env.MONGO_BACKUP_URI) {
        console.log('ℹ️ [MongoBackup] MONGO_BACKUP_URI not set; secondary cluster backup disabled.');
        return;
    }

    if (cronTask) return;

    const scheduleExpr = process.env.MONGO_BACKUP_CRON || DEFAULT_CRON;
    cronTask = cron.schedule(
        scheduleExpr,
        async () => {
            await runMongoClusterBackup();
        },
        { timezone: 'Asia/Colombo' }
    );

    console.log(`✅ [MongoBackup] Hourly cluster backup scheduled (${scheduleExpr}, Asia/Colombo).`);

    // Run an initial backup 20 seconds after startup so a fresh mirror is always ready
    setTimeout(() => {
        runMongoClusterBackup().catch(() => {});
    }, 20000);
};
