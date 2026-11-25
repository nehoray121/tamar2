const mongoose = require('mongoose');
const { registerModel } = require('../../infrastructure/database/modelFactory.js');

const schema = new mongoose.Schema({
    userId: { type: mongoose.Schema.Types.ObjectId, required: true },
    lessonId: { type: String, required: true },
    lessonVersion: { type: Number, required: true },
    stepId: { type: String, required: true },
    finished: { type: Boolean, default: false },
    revision: { type: Number, required: true, default: 1 }
}, { collection: 'learningProgress', timestamps: true, strict: 'throw' });
schema.index({ userId: 1, lessonId: 1 }, { unique: true, name: 'uniq_user_learning_lesson' });
module.exports = registerModel('LearningProgress', schema, { database: 'users', collection: 'learningProgress' });
