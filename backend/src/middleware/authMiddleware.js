import jwt from 'jsonwebtoken';
import asyncHandler from 'express-async-handler';
import User from '../models/User.js';

// Protect routes — verify JWT
export const protect = asyncHandler(async (req, res, next) => {
    let token;

    // Check Authorization header
    if (req.headers.authorization?.startsWith('Bearer')) {
        token = req.headers.authorization.split(' ')[1];
    }

    if (!token) {
        res.status(401);
        throw new Error('Not authorized, no token provided');
    }

    // Only a bad or expired token is "not authorized" (401 = the app logs the user out).
    // A database hiccup while loading the user used to be turned into a 401 as well,
    // which signed people out in the middle of their work; now it is a 503 instead.
    let decoded;
    try {
        decoded = jwt.verify(token, process.env.JWT_SECRET);
    } catch (error) {
        res.status(401);
        throw new Error('Not authorized, token invalid or expired');
    }

    let user;
    try {
        // Get user from database (excludes password)
        user = await User.findById(decoded.id);
    } catch (error) {
        res.status(503);
        throw new Error('Server is busy, please try again');
    }

    if (!user) {
        res.status(401);
        throw new Error('User not found');
    }

    if (!user.isActive) {
        res.status(403);
        throw new Error('Account is deactivated');
    }

    req.user = user;
    next();
});

// Restrict by role
export const authorize = (...roles) => {
    return (req, res, next) => {
        if (!req.user) {
            res.status(401);
            throw new Error('Not authorized');
        }
        if (!roles.includes(req.user.role)) {
            res.status(403);
            throw new Error(`Role '${req.user.role}' is not authorized for this action`);
        }
        next();
    };
};