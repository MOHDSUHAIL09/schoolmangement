import express from 'express';
import {
  getConversations,
  getMessages,
  sendMessage,
  clearMessages
} from '../controllers/chatController.js';
import { protect } from '../middleware/authMiddleware.js';

const router = express.Router();

router.use(protect);

router.get('/conversations', getConversations);
router.get('/messages/:receiverId', getMessages);
router.post('/messages', sendMessage);
router.delete('/messages/:receiverId', clearMessages);

export default router;
