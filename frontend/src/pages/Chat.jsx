import React, { useState, useEffect, useRef } from 'react';
import { chatAPI } from '../services/api.js';
import { getSocket } from '../services/socket.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useSchool } from '../context/SchoolContext.jsx';
import { formatDateTime } from '../utils/formatters.js';
import { SECURITY_PATTERNS, sanitizeInputText } from '../utils/securityPatterns.js';
import {
  MessageSquare,
  Search,
  Send,
  CheckCheck,
  ChevronLeft,
  Copy,
  Check,
  Trash2,
  GraduationCap,
  Users,
  Building2,
  Lock,
  Layers
} from 'lucide-react';

const AVATAR_TONES = [
  'bg-[#FFF0EB] text-[#FF5E3A] border-[#FFD5C5]',
  'bg-slate-900 text-white border-slate-700',
  'bg-emerald-50 text-emerald-700 border-emerald-200',
  'bg-amber-50 text-amber-800 border-amber-200',
  'bg-blue-50 text-blue-700 border-blue-200'
];

const getInitials = (name) => {
  const parts = String(name || 'SS').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'SS';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
};

const ChatAvatar = ({ contact, sizeClass = 'w-10 h-10 text-xs' }) => {
  const [imgFailed, setImgFailed] = useState(false);
  const src = contact?.profileImage?.trim();
  const initials = getInitials(contact?.name);
  const toneIndex =
    String(contact?._id || contact?.name || '')
      .split('')
      .reduce((acc, ch) => acc + ch.charCodeAt(0), 0) % AVATAR_TONES.length;

  useEffect(() => {
    setImgFailed(false);
  }, [src]);

  if (!src || imgFailed) {
    return (
      <div
        className={`${sizeClass} rounded-full shrink-0 border flex items-center justify-center font-bold select-none ${AVATAR_TONES[toneIndex]}`}
        aria-label={contact?.name || 'User avatar'}
      >
        {initials}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={contact?.name || 'Contact'}
      onError={() => setImgFailed(true)}
      className={`${sizeClass} rounded-full shrink-0 object-cover border border-slate-200 bg-slate-100`}
    />
  );
};

/**
 * Safely renders **bold** and `code` spans as React elements without innerHTML.
 */
const renderFormattedText = (text) => {
  if (!text) return null;
  const segments = String(text).split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return segments.map((seg, idx) => {
    if (seg.startsWith('**') && seg.endsWith('**') && seg.length > 4) {
      return (
        <strong key={idx} className="font-semibold">
          {seg.slice(2, -2)}
        </strong>
      );
    }
    if (seg.startsWith('`') && seg.endsWith('`') && seg.length > 2) {
      return (
        <code key={idx} className="px-1.5 py-0.5 rounded bg-black/5 font-mono text-[11px]">
          {seg.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={idx}>{seg}</React.Fragment>;
  });
};

export const Chat = () => {
  const { user } = useAuth();
  const { showToast } = useSchool();

  const [conversations, setConversations] = useState([]);
  const [activeContact, setActiveContact] = useState(null);
  const [messages, setMessages] = useState([]);
  const [newMessage, setNewMessage] = useState('');
  const [onlineUserIds, setOnlineUserIds] = useState([]);
  const [isTyping, setIsTyping] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [loading, setLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isClearing, setIsClearing] = useState(false);
  const [copiedId, setCopiedId] = useState(null);
  const [activeChannelFilter, setActiveChannelFilter] = useState('all');

  const messagesEndRef = useRef(null);
  const inputRef = useRef(null);
  const typingTimeoutRef = useRef(null);
  const streamIntervalRef = useRef(null);
  const activeContactRef = useRef(null);
  activeContactRef.current = activeContact;

  const stopActiveStream = () => {
    if (streamIntervalRef.current) {
      clearInterval(streamIntervalRef.current);
      streamIntervalRef.current = null;
    }
  };

  useEffect(() => {
    fetchConversations();
    return () => {
      stopActiveStream();
      clearTimeout(typingTimeoutRef.current);
    };
  }, []);

  // Socket listeners with strict 1-on-1 isolation
  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;

    const handleOnlineUsers = (users) => {
      setOnlineUserIds(users || []);
    };

    const handleMessageReceived = (msg) => {
      const currentUserId = (user?.id || user?._id)?.toString();
      const activeId = activeContactRef.current?._id?.toString();

      if (!currentUserId || !activeId) {
        fetchConversations();
        return;
      }

      const expectedRoom = [currentUserId, activeId].sort().join(':');
      if (msg.conversationId === expectedRoom) {
        setMessages((prev) => {
          if (prev.some((m) => m._id && msg._id && m._id.toString() === msg._id.toString())) {
            return prev;
          }
          return [...prev, msg];
        });
        setIsTyping(false);
      }
      fetchConversations();
    };

    const handleTyping = (room) => {
      const currentUserId = (user?.id || user?._id)?.toString();
      const activeId = activeContactRef.current?._id?.toString();
      if (!currentUserId || !activeId) return;
      if (room === [currentUserId, activeId].sort().join(':')) {
        setIsTyping(true);
      }
    };

    const handleStopTyping = (room) => {
      const currentUserId = (user?.id || user?._id)?.toString();
      const activeId = activeContactRef.current?._id?.toString();
      if (!currentUserId || !activeId) return;
      if (room === [currentUserId, activeId].sort().join(':')) {
        setIsTyping(false);
      }
    };

    socket.on('online_users', handleOnlineUsers);
    socket.on('message_received', handleMessageReceived);
    socket.on('typing', handleTyping);
    socket.on('stop_typing', handleStopTyping);

    if (user && (user.id || user._id)) {
      socket.emit('setup', user);
      socket.emit('get_online_users');
    }

    return () => {
      const currentUserId = (user?.id || user?._id)?.toString();
      if (socket && currentUserId && activeContactRef.current?._id) {
        const room = [currentUserId, activeContactRef.current._id.toString()].sort().join(':');
        socket.emit('leave_chat', room);
      }
      socket.off('online_users', handleOnlineUsers);
      socket.off('message_received', handleMessageReceived);
      socket.off('typing', handleTyping);
      socket.off('stop_typing', handleStopTyping);
    };
  }, [user]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'auto' });
  }, [messages.length, isTyping]);

  const fetchConversations = async () => {
    try {
      const res = await chatAPI.getConversations();
      if (res.success && res.data) {
        setConversations(res.data);
        if (!activeContactRef.current && res.data.length > 0) {
          selectConversation(res.data[0].user);
        }
      }
    } catch (err) {
      console.warn('Error fetching conversations:', err);
    } finally {
      setLoading(false);
    }
  };

  const selectConversation = async (contact) => {
    stopActiveStream();
    const socket = getSocket();
    const currentUserId = (user?.id || user?._id)?.toString();

    if (socket && currentUserId && activeContactRef.current?._id) {
      const prevRoom = [currentUserId, activeContactRef.current._id.toString()].sort().join(':');
      socket.emit('leave_chat', prevRoom);
    }

    setActiveContact(contact);
    activeContactRef.current = contact;
    setIsTyping(false);

    try {
      const res = await chatAPI.getMessages(contact._id);
      if (res.success) {
        setMessages(res.data || []);
      }

      if (socket && currentUserId && contact?._id) {
        const convRoom = [currentUserId, contact._id.toString()].sort().join(':');
        socket.emit('join_chat', convRoom);
      }
      setConversations((prev) =>
        prev.map((c) => (c.user?._id === contact._id ? { ...c, unreadCount: 0 } : c))
      );
    } catch (err) {
      showToast(err.message, 'error', 'Error Loading Messages');
    }
  };

  const handleClearConversation = async () => {
    if (!activeContact || isClearing || isSubmitting) return;
    stopActiveStream();
    setIsClearing(true);
    try {
      const res = await chatAPI.clearMessages(activeContact._id);
      if (res.success) {
        setMessages([]);
        setConversations((prev) =>
          prev.map((c) =>
            c.user?._id === activeContact._id ? { ...c, lastMessage: '', lastMessageTime: null, unreadCount: 0 } : c
          )
        );
        showToast('Conversation cleared.', 'success', 'Messages Cleared');
        inputRef.current?.focus();
      }
    } catch (err) {
      showToast(err.message || 'Could not clear messages.', 'error', 'Clear Failed');
    } finally {
      setIsClearing(false);
    }
  };

  const isRtlText = (text) => /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/.test(text || '');

  const handleCopyMessage = (id, text) => {
    if (!text) return;
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const sendMessage = async (textToSend) => {
    const messageText = String(textToSend || '').trim();
    if (!messageText || !activeContact || isSubmitting) return;

    stopActiveStream();
    setNewMessage('');
    setIsSubmitting(true);

    const tempId = 'temp-' + Date.now();
    const tempUserMsg = {
      _id: tempId,
      senderId: {
        _id: user.id || user._id,
        name: user.name,
        role: user.role
      },
      receiverId: activeContact,
      message: messageText,
      createdAt: new Date().toISOString()
    };

    setMessages((prev) => [...prev, tempUserMsg]);
    setIsTyping(true);

    const socket = getSocket();
    if (socket && user) {
      const convRoom = [user.id || user._id, activeContact._id].sort().join(':');
      socket.emit('stop_typing', convRoom);
    }

    try {
      const res = await chatAPI.sendMessage({
        receiverId: activeContact._id,
        message: messageText
      });

      if (res.success) {
        if (res.data) {
          setMessages((prev) => prev.map((m) => (m._id === tempId ? res.data : m)));
        }

        if (res.aiReply) {
          setIsTyping(false);
          const replyId = res.aiReply._id || 'reply-' + Date.now();
          const fullText = res.aiReply.message;

          let alreadyRenderedBySocket = false;
          setMessages((prev) => {
            if (prev.some((m) => m._id && m._id.toString() === replyId.toString())) {
              alreadyRenderedBySocket = true;
              return prev;
            }
            return [...prev, { ...res.aiReply, message: '' }];
          });

          if (alreadyRenderedBySocket) {
            fetchConversations();
          } else {
            let step = 0;
            const totalSteps = 4;
            const chunkSize = Math.max(16, Math.ceil(fullText.length / totalSteps));
            let currentLen = 0;

            streamIntervalRef.current = setInterval(() => {
              step += 1;
              currentLen = Math.min(fullText.length, currentLen + chunkSize);
              if (currentLen >= fullText.length || step >= totalSteps) {
                stopActiveStream();
                setMessages((prev) =>
                  prev.map((m) => (m._id?.toString() === replyId.toString() ? { ...res.aiReply, message: fullText } : m))
                );
                messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
                fetchConversations();
              } else {
                setMessages((prev) =>
                  prev.map((m) =>
                    m._id?.toString() === replyId.toString() ? { ...res.aiReply, message: fullText.slice(0, currentLen) } : m
                  )
                );
              }
            }, 14);
          }
        } else {
          setIsTyping(false);
          fetchConversations();
        }
      }
    } catch (err) {
      setIsTyping(false);
      setMessages((prev) => [
        ...prev,
        {
          _id: 'err-' + Date.now(),
          senderId: activeContact,
          message: err.message || "Unable to send your message right now. Please try again.",
          createdAt: new Date().toISOString()
        }
      ]);
    } finally {
      setIsSubmitting(false);
      inputRef.current?.focus();
    }
  };

  const handleSubmit = async (e) => {
    if (e) e.preventDefault();
    await sendMessage(newMessage);
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const handleTyping = (e) => {
    setNewMessage(e.target.value);
    const socket = getSocket();
    if (!socket || !activeContact) return;

    const convRoom = [user.id || user._id, activeContact._id].sort().join(':');
    socket.emit('typing', convRoom);

    clearTimeout(typingTimeoutRef.current);
    typingTimeoutRef.current = setTimeout(() => {
      socket.emit('stop_typing', convRoom);
    }, 1500);
  };

  const getConversationChannelType = (c) => {
    if (c.channelType) return c.channelType;
    const myRole = user?.role;
    const otherRole = c.user?.role;
    if ((myRole === 'student' && otherRole === 'teacher') || (myRole === 'teacher' && otherRole === 'student')) {
      return 'student_teacher';
    }
    if ((myRole === 'parent' && otherRole === 'teacher') || (myRole === 'teacher' && otherRole === 'parent')) {
      return 'parent_teacher';
    }
    if (
      (['super_admin', 'admin', 'principal'].includes(myRole) && otherRole === 'teacher') ||
      (['super_admin', 'admin', 'principal'].includes(otherRole) && myRole === 'teacher')
    ) {
      return 'admin_teacher';
    }
    if (
      (['super_admin', 'admin', 'principal'].includes(myRole) && otherRole === 'parent') ||
      (['super_admin', 'admin', 'principal'].includes(otherRole) && myRole === 'parent')
    ) {
      return 'admin_parent';
    }
    if (
      (['super_admin', 'admin', 'principal'].includes(myRole) && otherRole === 'student') ||
      (['super_admin', 'admin', 'principal'].includes(otherRole) && myRole === 'student')
    ) {
      return 'admin_student';
    }
    return 'general';
  };

  const getChannelTabs = () => {
    const role = user?.role;
    if (role === 'teacher') {
      return [
        { id: 'all', label: 'All', icon: Layers },
        { id: 'student_teacher', label: 'Students', icon: GraduationCap },
        { id: 'parent_teacher', label: 'Parents', icon: Users },
        { id: 'admin_teacher', label: 'Staff', icon: Building2 }
      ];
    }
    if (['super_admin', 'admin', 'principal'].includes(role)) {
      return [
        { id: 'all', label: 'All', icon: Layers },
        { id: 'admin_teacher', label: 'Faculty', icon: Building2 },
        { id: 'admin_parent', label: 'Parents', icon: Users },
        { id: 'admin_student', label: 'Students', icon: GraduationCap }
      ];
    }
    if (role === 'parent') {
      return [
        { id: 'all', label: 'All', icon: Layers },
        { id: 'parent_teacher', label: 'Teachers', icon: Users },
        { id: 'admin_parent', label: 'Administration', icon: Building2 }
      ];
    }
    if (role === 'student') {
      return [
        { id: 'all', label: 'All', icon: Layers },
        { id: 'student_teacher', label: 'Teachers', icon: GraduationCap },
        { id: 'admin_student', label: 'Support Desk', icon: Building2 }
      ];
    }
    return [{ id: 'all', label: 'All', icon: Layers }];
  };

  const getUnreadForChannel = (channelId) => {
    if (channelId === 'all') {
      return conversations.reduce((acc, c) => acc + (c.unreadCount || 0), 0);
    }
    return conversations
      .filter((c) => getConversationChannelType(c) === channelId)
      .reduce((acc, c) => acc + (c.unreadCount || 0), 0);
  };

  const getSuggestedQuestions = () => {
    const role = user?.role;
    if (['super_admin', 'admin', 'principal'].includes(role)) {
      return [
        'Total students aur teachers kitne hain?',
        'Pending fees summary batao',
        'Science exhibition kab hai?',
        'Bus route aur driver details?'
      ];
    }
    if (role === 'teacher') {
      return [
        'Kal school khula hai?',
        'Aarav ki attendance kitni hai?',
        'Naya notice kya hai?',
        'Upcoming exams schedule?'
      ];
    }
    return [
      'Meri attendance kitni hai?',
      'Fees kitni baaki hai?',
      'Kal school khula hai?',
      'Homework kya mila hai?'
    ];
  };

  const suggestedQuestions = getSuggestedQuestions();

  const filteredConversations = conversations.filter((c) => {
    const channel = getConversationChannelType(c);
    if (activeChannelFilter !== 'all' && channel !== activeChannelFilter) {
      return false;
    }
    if (searchTerm.trim()) {
      return c.user?.name?.toLowerCase().includes(searchTerm.toLowerCase());
    }
    return true;
  });

  const activeChannelType = activeContact ? getConversationChannelType({ user: activeContact }) : null;

  const getPrivacyCaption = (type) => {
    if (type === 'student_teacher') return 'Private Student–Teacher thread';
    if (type === 'parent_teacher') return 'Confidential Parent–Teacher consultation';
    if (type === 'admin_teacher') return 'Internal Faculty & Administration room';
    if (type === 'admin_parent') return 'Official Parent–Administration desk';
    if (type === 'admin_student') return 'Private Student Support thread';
    return 'Private 1-on-1 conversation';
  };

  return (
    <div className="h-[calc(100vh-5.75rem)] min-h-[540px] flex flex-col gap-3">
      {/* Editorial Header */}
      <div className="flex items-center justify-between gap-4 shrink-0 px-0.5">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">Messages</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Direct school desk &amp; private 1-on-1 messaging across faculty, parents, and students.
          </p>
        </div>

        <div className="hidden sm:flex items-center gap-2 text-xs text-slate-500 bg-white border border-slate-200/80 px-3 py-1.5 rounded-full shadow-2xs shrink-0">
          <Lock className="w-3.5 h-3.5 text-[#FF5E3A]" />
          <span className="font-medium text-slate-700">End-to-end role isolated</span>
        </div>
      </div>

      {/* Main Split Workspace */}
      <div className="flex-1 bg-white rounded-2xl border border-slate-200/90 shadow-sm overflow-hidden flex min-h-0">
        {/* Left Contacts Sidebar */}
        <div
          className={`w-full sm:w-72 md:w-80 border-r border-slate-200/80 flex flex-col bg-slate-50/40 shrink-0 ${
            activeContact ? 'hidden sm:flex' : 'flex'
          }`}
        >
          {/* Search */}
          <div className="p-3 border-b border-slate-200/80 bg-white shrink-0">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                pattern={SECURITY_PATTERNS.search.pattern}
                title={SECURITY_PATTERNS.search.title}
                maxLength={100}
                onChange={(e) => setSearchTerm(sanitizeInputText(e.target.value))}
                placeholder="Search people..."
                className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200/80 rounded-xl text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:bg-white focus:border-[#FF5E3A] transition"
              />
            </div>

            {/* Clean Segmented Channel Filter */}
            <div className="flex flex-wrap items-center gap-1 mt-2.5">
              {getChannelTabs().map((tab) => {
                const IconComp = tab.icon;
                const isActive = activeChannelFilter === tab.id;
                const unread = getUnreadForChannel(tab.id);
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveChannelFilter(tab.id)}
                    className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold transition whitespace-nowrap cursor-pointer shrink-0 ${
                      isActive
                        ? 'bg-[#0F172A] text-white'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <IconComp className={`w-3 h-3 ${isActive ? 'text-[#FF5E3A]' : 'text-slate-400'}`} />
                    <span>{tab.label}</span>
                    {unread > 0 && (
                      <span className="px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-[#FF5E3A] text-white leading-none">
                        {unread}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Contact Rows */}
          <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
            {loading ? (
              <div className="p-6 text-center text-xs text-slate-400">Loading directory...</div>
            ) : filteredConversations.length > 0 ? (
              filteredConversations.map((c) => {
                const isSelected = activeContact?._id === c.user._id;
                const isOnline = onlineUserIds.includes(c.user._id);

                return (
                  <button
                    key={c.user._id}
                    type="button"
                    onClick={() => selectConversation(c.user)}
                    className={`w-full px-3.5 py-3 flex items-center gap-3 text-left transition cursor-pointer ${
                      isSelected ? 'bg-white border-l-[3px] border-[#FF5E3A]' : 'hover:bg-white/80'
                    }`}
                  >
                    <div className="relative shrink-0">
                      <ChatAvatar contact={c.user} sizeClass="w-10 h-10 text-xs" />
                      {isOnline && (
                        <span
                          className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white"
                          title="Online"
                        />
                      )}
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[13px] font-semibold text-slate-900 truncate">{c.user.name}</span>
                        {c.unreadCount > 0 && (
                          <span className="min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-bold bg-[#FF5E3A] text-white flex items-center justify-center shrink-0">
                            {c.unreadCount}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 text-[11px] text-slate-500 mt-0.5 truncate">
                        <span className="capitalize font-medium text-slate-600 shrink-0">
                          {c.user.role?.replace('_', ' ')}
                        </span>
                        <span className="text-slate-300">&bull;</span>
                        <span className="truncate text-slate-400">
                          {c.lastMessage ? c.lastMessage.replace(/\*\*|`/g, '') : 'Start conversation'}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })
            ) : (
              <div className="p-8 text-center text-xs text-slate-400">No contacts found.</div>
            )}
          </div>
        </div>

        {/* Right Conversation Thread */}
        {activeContact ? (
          <div className="flex-1 flex flex-col min-w-0 bg-white">
            {/* Clean Single-Line Header */}
            <div className="px-4 py-3 border-b border-slate-200/80 flex items-center justify-between gap-3 bg-white shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => setActiveContact(null)}
                  className="sm:hidden p-1.5 -ml-1 text-slate-500 hover:text-slate-900 shrink-0"
                  title="Back"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
                <div className="relative shrink-0">
                  <ChatAvatar contact={activeContact} sizeClass="w-9 h-9 text-xs" />
                  {onlineUserIds.includes(activeContact._id) && (
                    <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white" />
                  )}
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-slate-900 truncate leading-tight">
                    {activeContact.name}
                  </h3>
                  <p className="text-[11px] text-slate-500 flex items-center gap-1.5 mt-0.5 truncate">
                    <span className="capitalize">{activeContact.role?.replace('_', ' ')}</span>
                    <span>&bull;</span>
                    <span className={onlineUserIds.includes(activeContact._id) ? 'text-emerald-600 font-medium' : 'text-slate-400'}>
                      {onlineUserIds.includes(activeContact._id) ? 'Online' : 'Available'}
                    </span>
                    <span className="hidden md:inline">&bull;</span>
                    <span className="hidden md:inline text-slate-400 truncate">
                      {getPrivacyCaption(activeChannelType)}
                    </span>
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {messages.length > 0 && (
                  <button
                    type="button"
                    onClick={handleClearConversation}
                    disabled={isClearing || isSubmitting}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium text-slate-500 hover:text-red-600 hover:bg-red-50/70 transition cursor-pointer disabled:opacity-40 whitespace-nowrap"
                    title="Clear conversation"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">{isClearing ? 'Clearing...' : 'Clear'}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Clean Message History */}
            <div className="flex-1 px-4 sm:px-6 py-4 overflow-y-auto space-y-3 bg-[#FAF9F7] min-h-0">
              {messages.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center max-w-md mx-auto px-4">
                  <div className="w-11 h-11 rounded-2xl bg-[#FFF0EB] border border-[#FFD5C5] flex items-center justify-center text-[#FF5E3A] mb-3">
                    <MessageSquare className="w-5 h-5" />
                  </div>
                  <h4 className="text-sm font-semibold text-slate-900">
                    Message {activeContact.name}
                  </h4>
                  <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                    Ask about school schedules, attendance, pending fees, transport routes, notices, math, or any general topic.
                  </p>

                  <div className="mt-4 flex flex-wrap gap-1.5 justify-center">
                    {suggestedQuestions.map((q, idx) => (
                      <button
                        key={idx}
                        type="button"
                        disabled={isSubmitting}
                        onClick={() => sendMessage(q)}
                        className="px-3 py-1.5 rounded-full bg-white border border-slate-200 hover:border-[#FF5E3A] hover:text-[#FF5E3A] text-xs text-slate-700 transition cursor-pointer disabled:opacity-40"
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                messages.map((msg, index) => {
                  const isMe =
                    (msg.senderId?._id || msg.senderId)?.toString() === (user.id || user._id)?.toString();
                  const isRtl = isRtlText(msg.message);

                  return (
                    <div
                      key={msg._id || index}
                      className={`flex flex-col group ${isMe ? 'items-end' : 'items-start'}`}
                    >
                      <div className="relative max-w-[85%] sm:max-w-[75%]">
                        <div
                          dir={isRtl ? 'rtl' : 'ltr'}
                          className={`px-3.5 py-2.5 rounded-2xl text-[13.5px] leading-relaxed ${
                            isMe
                              ? 'bg-[#0F172A] text-white rounded-br-sm'
                              : 'bg-white text-slate-800 border border-slate-200/80 rounded-bl-sm shadow-2xs'
                          }`}
                        >
                          <div className="whitespace-pre-line break-words">{renderFormattedText(msg.message)}</div>
                        </div>

                        {!isMe && msg.message && (
                          <button
                            type="button"
                            onClick={() => handleCopyMessage(msg._id || index, msg.message)}
                            className="absolute -right-7 top-1.5 opacity-0 group-hover:opacity-100 p-1 rounded-md bg-white border border-slate-200 text-slate-400 hover:text-slate-700 transition-opacity shadow-2xs cursor-pointer"
                            title="Copy message"
                          >
                            {copiedId === (msg._id || index) ? (
                              <Check className="w-3 h-3 text-[#FF5E3A]" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                          </button>
                        )}
                      </div>

                      <div className="flex items-center gap-1 text-[10px] text-slate-400 mt-1 px-1">
                        <span>{formatDateTime(msg.createdAt)}</span>
                        {isMe && <CheckCheck className="w-3 h-3 text-[#FF5E3A]" />}
                      </div>
                    </div>
                  );
                })
              )}

              {isTyping && (
                <div className="flex items-start">
                  <div className="px-3.5 py-2.5 rounded-2xl rounded-bl-sm bg-white border border-slate-200/80 shadow-2xs flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-slate-400 animate-bounce" />
                    <span className="w-1.5 h-1.5 rounded-full bg-slate-400 animate-bounce [animation-delay:0.15s]" />
                    <span className="w-1.5 h-1.5 rounded-full bg-slate-400 animate-bounce [animation-delay:0.3s]" />
                  </div>
                </div>
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* Subtle Suggestion Strip */}
            {messages.length > 0 && (
              <div className="px-4 py-1.5 bg-white border-t border-slate-100 flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
                {suggestedQuestions.map((q, idx) => (
                  <button
                    key={idx}
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => sendMessage(q)}
                    className="px-2.5 py-1 rounded-full bg-slate-50 border border-slate-200/80 hover:border-[#FF5E3A]/60 hover:bg-[#FFF0EB]/50 hover:text-[#FF5E3A] text-[11px] text-slate-600 shrink-0 transition cursor-pointer disabled:opacity-40"
                  >
                    {q}
                  </button>
                ))}
              </div>
            )}

            {/* Sleek Editorial Input Bar */}
            <div className="p-3 bg-white border-t border-slate-200/80 shrink-0">
              <form
                onSubmit={handleSubmit}
                className="flex items-center gap-2 bg-slate-50 border border-slate-200/90 rounded-xl px-3 py-1.5 focus-within:bg-white focus-within:border-[#FF5E3A] focus-within:ring-2 focus-within:ring-[#FF5E3A]/10 transition"
              >
                <input
                  ref={inputRef}
                  type="text"
                  value={newMessage}
                  maxLength={2000}
                  onChange={handleTyping}
                  onKeyDown={handleKeyDown}
                  placeholder={`Write a message to ${activeContact.name}...`}
                  className="flex-1 bg-transparent py-1.5 text-[13px] text-slate-900 placeholder-slate-400 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={!newMessage.trim() || isSubmitting}
                  className="w-8 h-8 rounded-lg bg-[#FF5E3A] hover:bg-[#E84E2A] text-white flex items-center justify-center transition disabled:opacity-35 cursor-pointer shrink-0"
                  title="Send"
                >
                  <Send className="w-3.5 h-3.5" />
                </button>
              </form>
            </div>
          </div>
        ) : (
          <div className="flex-1 hidden sm:flex flex-col items-center justify-center text-center p-8 text-slate-400 bg-white">
            <MessageSquare className="w-10 h-10 mb-3 text-slate-300 stroke-[1.5]" />
            <h3 className="text-sm font-semibold text-slate-800">Select a conversation</h3>
            <p className="text-xs text-slate-400 mt-1 max-w-xs">
              Choose a contact on the left to open a private conversation.
            </p>
          </div>
        )}
      </div>
    </div>
  );
};

export default Chat;
