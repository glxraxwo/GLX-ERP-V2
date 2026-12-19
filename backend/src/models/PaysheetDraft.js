import mongoose from 'mongoose';

// Manual paysheet days that were typed on screen but not saved with "Save Sheet" yet (v79).
// One document per employee; each entry is one calendar day ('YYYY-MM-DD').
//   local = the row as typed on screen, base = the row as the server gave it when typing started.
// The paysheet only puts a day back if the saved day still equals `base` (nobody changed it since).
const draftDaySchema = new mongoose.Schema({
    date:  { type: String, required: true },
    local: { type: mongoose.Schema.Types.Mixed, required: true },
    base:  { type: mongoose.Schema.Types.Mixed, default: null }
}, { _id: false });

const paysheetDraftSchema = new mongoose.Schema({
    employeeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true, unique: true },
    days:       { type: [draftDaySchema], default: [] },
    updatedBy:  { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }
}, { timestamps: true, minimize: false });

const PaysheetDraft = mongoose.model('PaysheetDraft', paysheetDraftSchema);
export default PaysheetDraft;
