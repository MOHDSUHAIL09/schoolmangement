import ParentNotification, { PARENT_NOTIFICATION_CATEGORIES } from '../models/ParentNotification.js';
import { syncUpcomingParentAlerts } from '../services/parentNotificationService.js';

// @desc    Get all notifications for authenticated parent (syncs upcoming exam/result/fee alerts)
// @route   GET /api/parent-notifications
// @access  Private (Parent)
export const getMyParentNotifications = async (req, res, next) => {
  try {
    await syncUpcomingParentAlerts(req.user._id);

    const { category, studentId, unreadOnly, limit = 50 } = req.safeQuery || req.query || {};
    const query = { parentId: req.user._id };

    if (category && PARENT_NOTIFICATION_CATEGORIES.includes(category)) {
      query.category = category;
    }

    if (studentId) {
      query.studentId = studentId;
    }

    if (unreadOnly === 'true') {
      query.isRead = false;
    }

    const safeLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 50));

    const [notifications, unreadCount] = await Promise.all([
      ParentNotification.find(query).sort({ createdAt: -1 }).limit(safeLimit),
      ParentNotification.countDocuments({ parentId: req.user._id, isRead: false })
    ]);

    res.status(200).json({
      success: true,
      count: notifications.length,
      unreadCount,
      data: notifications
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Mark a single parent notification as read
// @route   PUT /api/parent-notifications/:id/read
// @access  Private (Parent)
export const markParentNotificationRead = async (req, res, next) => {
  try {
    const doc = await ParentNotification.findOneAndUpdate(
      { _id: req.params.id, parentId: req.user._id },
      { $set: { isRead: true, readAt: new Date() } },
      { new: true }
    );

    if (!doc) {
      return res.status(404).json({
        success: false,
        message: 'Notification not found.'
      });
    }

    const unreadCount = await ParentNotification.countDocuments({
      parentId: req.user._id,
      isRead: false
    });

    res.status(200).json({
      success: true,
      unreadCount,
      data: doc
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Mark all notifications as read for authenticated parent
// @route   PUT /api/parent-notifications/read-all
// @access  Private (Parent)
export const markAllParentNotificationsRead = async (req, res, next) => {
  try {
    await ParentNotification.updateMany(
      { parentId: req.user._id, isRead: false },
      { $set: { isRead: true, readAt: new Date() } }
    );

    res.status(200).json({
      success: true,
      unreadCount: 0,
      message: 'All parent notifications marked as read.'
    });
  } catch (err) {
    next(err);
  }
};
