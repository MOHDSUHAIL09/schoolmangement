import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ScanFace,
  Smartphone,
  Hand,
  Sun,
  Moon,
  Users,
  CheckCircle2,
  XCircle,
  Clock,
  UserCheck,
  Percent,
  Activity,
  ShieldCheck,
  Settings,
  FileSpreadsheet,
  Edit3,
  History,
  UserPlus,
  Search,
  RefreshCw,
  Lock,
  LogOut
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { faceAttendanceAPI, attendanceAPI } from '../services/api.js';
import { getSocket } from '../services/socket.js';
import { exportToExcel } from '../utils/exportExcel.js';
import { CameraKioskPanel } from '../components/attendance/CameraKioskPanel.jsx';
import { FaceEnrollmentPanel } from '../components/attendance/FaceEnrollmentPanel.jsx';

const getLocalIsoDate = () => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const METHOD_META = {
  face_ai: { label: 'AI Face Cam', cls: 'bg-cyan-500/15 text-cyan-500' },
  face_mobile: { label: 'Mobile AI Cam', cls: 'bg-violet-500/15 text-violet-500' },
  manual: { label: 'Manual Desk', cls: 'bg-amber-500/15 text-amber-500' },
  bulk: { label: 'Class Sheet', cls: 'bg-slate-500/15 text-slate-400' }
};

export const SmartAttendance = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const role = user?.role || 'student';
  const isLeadership = ['super_admin', 'admin', 'principal'].includes(role);

  const [isDark, setIsDark] = useState(() => localStorage.getItem('smartAttendanceTheme') === 'dark');
  const [activeTab, setActiveTab] = useState('dashboard'); // dashboard | camera | manual | enrollment | records
  const [cameraMode, setCameraMode] = useState('face_ai'); // face_ai | face_mobile
  const [selectedDate, setSelectedDate] = useState(getLocalIsoDate());

  const [dashboardData, setDashboardData] = useState({
    stats: {
      totalStudents: 0,
      markedStudents: 0,
      presentToday: 0,
      absentToday: 0,
      lateArrivals: 0,
      unmarkedStudents: 0,
      attendancePercentage: 0,
      totalTeachers: 0,
      teachersPresent: 0,
      enrolledStudentCount: 0,
      enrolledTeacherCount: 0
    },
    liveActivity: [],
    cameraSettings: {}
  });
  const [roster, setRoster] = useState({ students: [], teachers: [] });
  const [loadingDash, setLoadingDash] = useState(true);
  const [toastMsg, setToastMsg] = useState(null);

  // Manual fallback state
  const [manualType, setManualType] = useState('student');
  const [manualSession, setManualSession] = useState('Daily');
  const [manualSearch, setManualSearch] = useState('');
  const [manualClassFilter, setManualClassFilter] = useState('all');
  const [manualRemark, setManualRemark] = useState('');
  const [markingId, setMarkingId] = useState('');

  // Records & audit state
  const [historyType, setHistoryType] = useState('student');
  const [historySession, setHistorySession] = useState('all');
  const [historyMethod, setHistoryMethod] = useState('all');
  const [historyRows, setHistoryRows] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const [auditModal, setAuditModal] = useState(null); // { record, status, reason, remarks }
  const [expandedAuditId, setExpandedAuditId] = useState(null);

  // Camera policy settings form
  const [policyForm, setPolicyForm] = useState({
    minConfidenceThreshold: 72,
    requireLiveness: true,
    allowMobileCamera: true,
    lateThresholdTime: '08:45 AM',
    retentionDays: 365
  });
  const [savingPolicy, setSavingPolicy] = useState(false);

  useEffect(() => {
    if (role === 'student' || role === 'parent') {
      navigate('/attendance', { replace: true });
    }
  }, [role, navigate]);

  const toggleTheme = () => {
    setIsDark((prev) => {
      const next = !prev;
      localStorage.setItem('smartAttendanceTheme', next ? 'dark' : 'light');
      return next;
    });
  };

  const showToast = useCallback((type, text) => {
    setToastMsg({ type, text });
    setTimeout(() => setToastMsg(null), 4500);
  }, []);

  const fetchDashboard = useCallback(async () => {
    try {
      const [dashRes, rosterRes] = await Promise.all([
        faceAttendanceAPI.getDashboard({ localDate: selectedDate }),
        faceAttendanceAPI.getProfiles()
      ]);
      if (dashRes.data?.data) {
        setDashboardData(dashRes.data.data);
        const cfg = dashRes.data.data.cameraSettings;
        if (cfg) {
          setPolicyForm({
            minConfidenceThreshold: cfg.minConfidenceThreshold ?? 72,
            requireLiveness: cfg.requireLiveness !== false,
            allowMobileCamera: cfg.allowMobileCamera !== false,
            lateThresholdTime: cfg.lateThresholdTime || '08:45 AM',
            retentionDays: cfg.retentionDays || 365
          });
        }
      }
      if (rosterRes.data?.data) {
        setRoster(rosterRes.data.data);
      }
    } catch (err) {
      showToast('error', err.response?.data?.message || 'Unable to load Smart Attendance dashboard.');
    } finally {
      setLoadingDash(false);
    }
  }, [selectedDate, showToast]);

  const fetchHistory = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const res = await faceAttendanceAPI.getHistory({
        localDate: selectedDate,
        personType: historyType,
        session: historySession,
        method: historyMethod
      });
      setHistoryRows(res.data?.data || []);
    } catch (err) {
      showToast('error', err.response?.data?.message || 'Failed to load attendance history.');
    } finally {
      setLoadingHistory(false);
    }
  }, [selectedDate, historyType, historySession, historyMethod, showToast]);

  useEffect(() => {
    if (role === 'student' || role === 'parent') return;
    fetchDashboard();
  }, [role, fetchDashboard]);

  useEffect(() => {
    if (activeTab === 'records') {
      fetchHistory();
    }
  }, [activeTab, fetchHistory]);

  // Real-time Socket.IO dashboard synchronization
  useEffect(() => {
    const socket = getSocket();
    if (!socket) return undefined;

    const handleRealtimeEvent = (payload) => {
      if (payload?.record) {
        setDashboardData((prev) => {
          const exists = prev.liveActivity.some((item) => item._id === payload.record._id);
          const nextActivity = exists
            ? prev.liveActivity.map((item) => (item._id === payload.record._id ? payload.record : item))
            : [payload.record, ...prev.liveActivity].slice(0, 20);
          return { ...prev, liveActivity: nextActivity };
        });
      }
      fetchDashboard();
      if (activeTab === 'records') {
        fetchHistory();
      }
    };

    socket.on('face_attendance_marked', handleRealtimeEvent);
    socket.on('attendance_updated', handleRealtimeEvent);
    return () => {
      socket.off('face_attendance_marked', handleRealtimeEvent);
      socket.off('attendance_updated', handleRealtimeEvent);
    };
  }, [fetchDashboard, fetchHistory, activeTab]);

  const handleManualMark = async (person, status) => {
    setMarkingId(person.personId);
    try {
      const res = await faceAttendanceAPI.markManual({
        personType: person.personType,
        personId: person.personId,
        status,
        session: manualSession,
        localDate: selectedDate,
        remarks: manualRemark || `Manual desk entry (${status})`,
        reason: 'Manual attendance fallback'
      });
      showToast('success', res.data?.message || `Marked ${person.name} ${status}.`);
      await fetchDashboard();
    } catch (err) {
      showToast('error', err.response?.data?.message || 'Failed to mark attendance.');
    } finally {
      setMarkingId('');
    }
  };

  const handleManualCheckOut = async (person) => {
    setMarkingId(person.personId);
    try {
      const res = await attendanceAPI.checkOut({
        studentId: person.personId,
        date: selectedDate,
        remarks: manualRemark || 'School exit check-out'
      });
      showToast('success', res?.message || `${person.name} checked out.`);
      await fetchDashboard();
    } catch (err) {
      showToast('error', err.message || 'Failed to record school exit.');
    } finally {
      setMarkingId('');
    }
  };

  const handleSaveAuditEdit = async (e) => {
    e.preventDefault();
    if (!auditModal?.record) return;
    try {
      const res = await faceAttendanceAPI.auditEdit(historyType, auditModal.record._id, {
        status: auditModal.status,
        remarks: auditModal.remarks,
        reason: auditModal.reason
      });
      showToast('success', res.data?.message || 'Audit record saved.');
      setAuditModal(null);
      fetchHistory();
      fetchDashboard();
    } catch (err) {
      showToast('error', err.response?.data?.message || 'Audit update rejected.');
    }
  };

  const handleSavePolicy = async (e) => {
    e.preventDefault();
    setSavingPolicy(true);
    try {
      const res = await faceAttendanceAPI.updateSettings(policyForm);
      showToast('success', res.data?.message || 'Camera policy settings updated.');
      fetchDashboard();
    } catch (err) {
      showToast('error', err.response?.data?.message || 'Unable to save settings.');
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleExportLogs = () => {
    if (!historyRows.length) return;
    const rows = historyRows.map((r) => ({
      Date: selectedDate,
      Type: r.personType,
      Name: r.name,
      ID: r.code,
      Details: r.subtitle,
      Session: r.session,
      Status: r.status,
      'Check-In': r.checkInTime,
      Method: METHOD_META[r.recognitionMethod]?.label || r.recognitionMethod,
      'Confidence %': r.recognitionConfidence ?? '-',
      'Liveness Verified': r.livenessVerified ? 'Yes' : 'No',
      Camera: r.deviceInfo?.label || '-',
      'Marked By': r.markedByName,
      Remarks: r.remarks
    }));
    exportToExcel(rows, `Smart_Attendance_${historyType}_${selectedDate}`);
  };

  const stats = dashboardData.stats || {};
  const classOptions = ['all', ...new Set((roster.students || []).map((s) => s.classGrade).filter(Boolean))];
  const manualList = (manualType === 'teacher' && isLeadership ? roster.teachers : roster.students).filter((item) => {
    if (manualType === 'student' && manualClassFilter !== 'all' && item.classGrade !== manualClassFilter) return false;
    if (!manualSearch.trim()) return true;
    const q = manualSearch.toLowerCase();
    return (
      item.name?.toLowerCase().includes(q) ||
      item.code?.toLowerCase().includes(q) ||
      item.subLabel?.toLowerCase().includes(q)
    );
  });

  // Theme tokens (using explicit slate-* colors for true Dark mode so tailwind custom dark-* light overrides don't interfere)
  const pageWrapCls = isDark ? 'bg-slate-950 text-slate-100' : 'bg-[#FFF6F2] text-slate-900';
  const cardCls = isDark ? 'bg-slate-900 border-slate-800 text-slate-100' : 'bg-white border-orange-100 text-slate-900';
  const mutedCls = isDark ? 'text-slate-400' : 'text-slate-500';
  const inputCls = isDark
    ? 'bg-slate-800 border-slate-700 text-slate-100 placeholder-slate-500'
    : 'bg-white border-slate-200 text-slate-800 placeholder-slate-400';

  const kpiCards = [
    { label: 'Total Students', value: stats.totalStudents ?? 0, icon: Users, color: 'text-sky-500 bg-sky-500/10' },
    { label: 'Present Today', value: stats.presentToday ?? 0, icon: CheckCircle2, color: 'text-emerald-500 bg-emerald-500/10' },
    { label: 'Absent Today', value: stats.absentToday ?? 0, icon: XCircle, color: 'text-rose-500 bg-rose-500/10' },
    { label: 'Late Arrivals', value: stats.lateArrivals ?? 0, icon: Clock, color: 'text-amber-500 bg-amber-500/10' },
    {
      label: isLeadership ? 'Teachers Present' : 'Enrolled Faces',
      value: isLeadership
        ? `${stats.teachersPresent ?? 0}/${stats.totalTeachers ?? 0}`
        : stats.enrolledStudentCount ?? 0,
      icon: UserCheck,
      color: 'text-violet-500 bg-violet-500/10'
    },
    { label: 'Attendance %', value: `${stats.attendancePercentage ?? 0}%`, icon: Percent, color: 'text-brand-coral bg-brand-coral/10' }
  ];

  const tabs = [
    { id: 'dashboard', label: 'Live Dashboard', icon: Activity },
    { id: 'camera', label: 'AI Camera Scanner', icon: ScanFace },
    { id: 'manual', label: 'Manual Attendance', icon: Hand },
    ...(isLeadership ? [{ id: 'enrollment', label: 'Face Enrollment', icon: UserPlus }] : []),
    { id: 'records', label: 'Records & Audit', icon: History }
  ];

  return (
    <div className={`min-h-screen -m-4 sm:-m-6 lg:-m-8 p-4 sm:p-6 lg:p-8 transition-colors duration-200 ${pageWrapCls}`}>
      <div className="max-w-7xl mx-auto space-y-6">
        {/* Header Bar */}
        <div className={`rounded-3xl border p-5 sm:p-6 shadow-sm flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 ${cardCls}`}>
          <div>
            <div className="flex flex-wrap items-center gap-2 mb-1">
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider bg-brand-coral/15 text-brand-coral">
                SchoolSphere AI Security
              </span>
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-500/15 text-emerald-500 flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-ping" />
                Live Socket Sync
              </span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight flex items-center gap-2.5">
              <ScanFace className="w-7 h-7 text-brand-coral shrink-0" />
              Smart AI Face Attendance
            </h1>
            <p className={`text-xs sm:text-sm mt-1 ${mutedCls}`}>
              Multi-device webcam &amp; mobile biometric recognition with anti-spoofing liveness, AES-256 vault, and instant manual fallback.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <input
              type="date"
              aria-label="Attendance Date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className={`px-3 py-2 rounded-xl border text-xs sm:text-sm font-semibold outline-none ${inputCls}`}
            />

            <button
              type="button"
              onClick={fetchDashboard}
              className={`p-2.5 rounded-xl border transition ${isDark ? 'border-slate-700 hover:bg-slate-800' : 'border-slate-200 hover:bg-slate-50'}`}
              title="Refresh Dashboard"
            >
              <RefreshCw className={`w-4 h-4 ${loadingDash ? 'animate-spin' : ''}`} />
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              className={`px-3.5 py-2 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition ${isDark ? 'border-slate-700 bg-slate-800 text-amber-300 hover:bg-slate-700' : 'border-slate-200 bg-slate-900 text-white hover:bg-slate-800'}`}
            >
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              {isDark ? 'Light Theme' : 'Dark Theme'}
            </button>
          </div>
        </div>

        {/* Toast Alert */}
        {toastMsg && (
          <div
            className={`rounded-2xl border px-4 py-3 text-xs sm:text-sm font-semibold flex items-center justify-between shadow-md ${
              toastMsg.type === 'success'
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-500'
                : 'bg-rose-500/15 border-rose-500/40 text-rose-500'
            }`}
          >
            <span>{toastMsg.text}</span>
            <button type="button" onClick={() => setToastMsg(null)} className="ml-4 text-xs underline">
              Dismiss
            </button>
          </div>
        )}

        {/* Three Attendance Modes Quick Switcher */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <button
            type="button"
            onClick={() => {
              setCameraMode('face_ai');
              setActiveTab('camera');
            }}
            className={`text-left p-4 rounded-2xl border transition flex items-start gap-3.5 ${
              activeTab === 'camera' && cameraMode === 'face_ai'
                ? 'border-cyan-500 ring-2 ring-cyan-500/20 ' + cardCls
                : cardCls + ' hover:border-cyan-400'
            }`}
          >
            <div className="w-11 h-11 rounded-2xl bg-cyan-500/15 text-cyan-500 flex items-center justify-center shrink-0">
              <ScanFace className="w-6 h-6" />
            </div>
            <div>
              <h3 className="font-bold text-sm">1. AI Face Recognition</h3>
              <p className={`text-xs mt-0.5 ${mutedCls}`}>Laptop, desktop &amp; USB webcam auto check-in.</p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setCameraMode('face_mobile');
              setActiveTab('camera');
            }}
            className={`text-left p-4 rounded-2xl border transition flex items-start gap-3.5 ${
              activeTab === 'camera' && cameraMode === 'face_mobile'
                ? 'border-violet-500 ring-2 ring-violet-500/20 ' + cardCls
                : cardCls + ' hover:border-violet-400'
            }`}
          >
            <div className="w-11 h-11 rounded-2xl bg-violet-500/15 text-violet-500 flex items-center justify-center shrink-0">
              <Smartphone className="w-6 h-6" />
            </div>
            <div>
              <h3 className="font-bold text-sm">2. Mobile Camera Attendance</h3>
              <p className={`text-xs mt-0.5 ${mutedCls}`}>Android &amp; iPhone front/rear camera lens switcher.</p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('manual')}
            className={`text-left p-4 rounded-2xl border transition flex items-start gap-3.5 ${
              activeTab === 'manual'
                ? 'border-brand-coral ring-2 ring-brand-coral/20 ' + cardCls
                : cardCls + ' hover:border-brand-coral'
            }`}
          >
            <div className="w-11 h-11 rounded-2xl bg-brand-coral/15 text-brand-coral flex items-center justify-center shrink-0">
              <Hand className="w-6 h-6" />
            </div>
            <div>
              <h3 className="font-bold text-sm">3. Manual Attendance</h3>
              <p className={`text-xs mt-0.5 ${mutedCls}`}>Zero-camera fallback when camera is unavailable.</p>
            </div>
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className={`p-1.5 rounded-2xl border flex flex-wrap gap-1.5 ${cardCls}`}>
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 transition ${
                  active
                    ? 'bg-brand-coral text-white shadow-sm'
                    : isDark
                      ? 'text-slate-300 hover:bg-slate-800'
                      : 'text-slate-600 hover:bg-orange-50'
                }`}
              >
                <Icon className="w-4 h-4" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* TAB 1: DASHBOARD & LIVE ACTIVITY */}
        {activeTab === 'dashboard' && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
              {kpiCards.map((kpi) => {
                const Icon = kpi.icon;
                return (
                  <div key={kpi.label} className={`rounded-2xl border p-4 shadow-sm ${cardCls}`}>
                    <div className={`w-9 h-9 rounded-xl flex items-center justify-center mb-3 ${kpi.color}`}>
                      <Icon className="w-5 h-5" />
                    </div>
                    <p className={`text-xs font-medium ${mutedCls}`}>{kpi.label}</p>
                    <p className="text-xl sm:text-2xl font-extrabold mt-0.5">{kpi.value}</p>
                  </div>
                );
              })}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Real-Time Attendance Feed */}
              <div className={`lg:col-span-8 rounded-2xl border p-5 shadow-sm ${cardCls}`}>
                <div className="flex items-center justify-between mb-4">
                  <h3 className="font-bold text-base flex items-center gap-2">
                    <Activity className="w-4 h-4 text-emerald-500" />
                    Live Attendance Activity
                  </h3>
                  <span className={`text-xs ${mutedCls}`}>Auto-updates in real time</span>
                </div>

                {dashboardData.liveActivity?.length === 0 ? (
                  <div className="py-12 text-center space-y-2">
                    <p className={`text-sm font-medium ${mutedCls}`}>No check-ins recorded yet for {selectedDate}.</p>
                    <button
                      type="button"
                      onClick={() => setActiveTab('camera')}
                      className="px-4 py-2 rounded-xl bg-brand-coral text-white text-xs font-bold"
                    >
                      Launch AI Camera Kiosk
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
                    {dashboardData.liveActivity.map((act) => {
                      const methodInfo = METHOD_META[act.recognitionMethod] || METHOD_META.manual;
                      return (
                        <div
                          key={act._id}
                          className={`p-3 rounded-xl border flex flex-wrap items-center justify-between gap-3 ${isDark ? 'border-slate-800 bg-slate-800/50' : 'border-slate-100 bg-slate-50/70'}`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            {act.profileImage ? (
                              <img src={act.profileImage} alt={act.name} className="w-10 h-10 rounded-xl object-cover shrink-0" />
                            ) : (
                              <div className="w-10 h-10 rounded-xl bg-brand-coral/15 text-brand-coral font-bold flex items-center justify-center shrink-0">
                                {act.name?.charAt(0)}
                              </div>
                            )}
                            <div className="min-w-0">
                              <p className="font-bold text-sm truncate">
                                {act.name}{' '}
                                <span className={`text-[11px] font-normal ${mutedCls}`}>({act.code})</span>
                              </p>
                              <p className={`text-xs truncate ${mutedCls}`}>
                                {act.subtitle} • {act.session} • {act.checkInTime}
                                {act.deviceLabel ? ` • ${act.deviceLabel}` : ''}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${methodInfo.cls}`}>
                              {methodInfo.label}
                              {act.recognitionConfidence ? ` ${act.recognitionConfidence}%` : ''}
                            </span>
                            <span
                              className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                                act.status === 'Present'
                                  ? 'bg-emerald-500/15 text-emerald-500'
                                  : act.status === 'Late'
                                    ? 'bg-amber-500/15 text-amber-500'
                                    : 'bg-rose-500/15 text-rose-500'
                              }`}
                            >
                              {act.status}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Biometric Readiness & Quick Summary */}
              <div className={`lg:col-span-4 rounded-2xl border p-5 shadow-sm space-y-4 ${cardCls}`}>
                <h3 className="font-bold text-base flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-cyan-500" />
                  Biometric Coverage
                </h3>

                <div className="space-y-3 text-xs">
                  <div className={`p-3.5 rounded-xl border ${isDark ? 'border-slate-800 bg-slate-800/40' : 'border-slate-100 bg-slate-50'}`}>
                    <div className="flex justify-between font-bold mb-1">
                      <span>Student Face Profiles</span>
                      <span className="text-emerald-500">
                        {stats.enrolledStudentCount ?? 0} / {stats.totalStudents ?? 0}
                      </span>
                    </div>
                    <p className={mutedCls}>AES-256-GCM encrypted with explicit consent.</p>
                  </div>

                  {isLeadership && (
                    <div className={`p-3.5 rounded-xl border ${isDark ? 'border-slate-800 bg-slate-800/40' : 'border-slate-100 bg-slate-50'}`}>
                      <div className="flex justify-between font-bold mb-1">
                        <span>Teacher Face Profiles</span>
                        <span className="text-violet-500">
                          {stats.enrolledTeacherCount ?? 0} / {stats.totalTeachers ?? 0}
                        </span>
                      </div>
                      <p className={mutedCls}>Faculty AI check-in ready.</p>
                    </div>
                  )}

                  <div className={`p-3.5 rounded-xl border ${isDark ? 'border-slate-800 bg-slate-800/40' : 'border-slate-100 bg-slate-50'}`}>
                    <div className="flex justify-between font-bold mb-1">
                      <span>Unmarked Students Today</span>
                      <span className="text-amber-500">{stats.unmarkedStudents ?? 0}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveTab('manual')}
                      className="text-brand-coral font-bold hover:underline mt-1"
                    >
                      Complete manually in desk mode →
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: AI CAMERA SCANNER */}
        {activeTab === 'camera' && (
          <CameraKioskPanel
            isDark={isDark}
            mode={cameraMode}
            canRecognizeTeachers={isLeadership}
            cameraSettings={dashboardData.cameraSettings}
            localDate={selectedDate}
            onAttendanceMarked={fetchDashboard}
            onSwitchToManual={() => setActiveTab('manual')}
          />
        )}

        {/* TAB 3: MANUAL ATTENDANCE FALLBACK */}
        {activeTab === 'manual' && (
          <div className={`rounded-2xl border p-5 shadow-sm space-y-4 ${cardCls}`}>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="font-bold text-base flex items-center gap-2">
                  <Hand className="w-5 h-5 text-brand-coral" />
                  Manual Attendance Fallback (No Camera Required)
                </h3>
                <p className={`text-xs ${mutedCls}`}>
                  Use when a camera is unavailable, offline, or for instant teacher/admin verification.
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                {isLeadership && (
                  <div className="flex rounded-xl overflow-hidden border border-slate-300/40">
                    <button
                      type="button"
                      onClick={() => setManualType('student')}
                      className={`px-3 py-1.5 text-xs font-bold ${manualType === 'student' ? 'bg-brand-coral text-white' : ''}`}
                    >
                      Students
                    </button>
                    <button
                      type="button"
                      onClick={() => setManualType('teacher')}
                      className={`px-3 py-1.5 text-xs font-bold ${manualType === 'teacher' ? 'bg-brand-coral text-white' : ''}`}
                    >
                      Teachers
                    </button>
                  </div>
                )}

                <select
                  aria-label="Manual Session"
                  value={manualSession}
                  onChange={(e) => setManualSession(e.target.value)}
                  className={`px-3 py-1.5 rounded-xl border text-xs font-semibold outline-none ${inputCls}`}
                >
                  <option value="Daily">Daily Session</option>
                  <option value="Morning">Morning Session</option>
                  <option value="Afternoon">Afternoon Session</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="relative">
                <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
                <input
                  type="text"
                  value={manualSearch}
                  onChange={(e) => setManualSearch(e.target.value)}
                  placeholder="Search student or faculty..."
                  className={`w-full pl-9 pr-3 py-2 rounded-xl border text-xs sm:text-sm outline-none ${inputCls}`}
                />
              </div>

              {manualType === 'student' && (
                <select
                  aria-label="Filter Class"
                  value={manualClassFilter}
                  onChange={(e) => setManualClassFilter(e.target.value)}
                  className={`px-3 py-2 rounded-xl border text-xs sm:text-sm outline-none ${inputCls}`}
                >
                  {classOptions.map((c) => (
                    <option key={c} value={c}>
                      {c === 'all' ? 'All Classes' : c}
                    </option>
                  ))}
                </select>
              )}

              <input
                type="text"
                value={manualRemark}
                onChange={(e) => setManualRemark(e.target.value)}
                placeholder="Optional note (e.g. Camera offline)"
                className={`px-3 py-2 rounded-xl border text-xs sm:text-sm outline-none ${inputCls}`}
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-[500px] overflow-y-auto pr-1">
              {manualList.map((person) => (
                <div
                  key={`${person.personType}-${person.personId}`}
                  className={`p-3.5 rounded-xl border flex flex-wrap items-center justify-between gap-3 ${isDark ? 'border-slate-800 bg-slate-800/40' : 'border-slate-100 bg-slate-50/60'}`}
                >
                  <div className="min-w-0">
                    <p className="font-bold text-sm truncate">{person.name}</p>
                    <p className={`text-xs truncate ${mutedCls}`}>
                      {person.code} • {person.subLabel}
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {[
                      ['Present', 'bg-emerald-600 hover:bg-emerald-700 text-white'],
                      ['Late', 'bg-amber-500 hover:bg-amber-600 text-white'],
                      ['Absent', 'bg-rose-600 hover:bg-rose-700 text-white']
                    ].map(([st, cls]) => (
                      <button
                        key={st}
                        type="button"
                        disabled={markingId === person.personId}
                        onClick={() => handleManualMark(person, st)}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition disabled:opacity-50 ${cls}`}
                      >
                        {st}
                      </button>
                    ))}
                    {person.personType === 'student' && (
                      <button
                        type="button"
                        disabled={markingId === person.personId}
                        onClick={() => handleManualCheckOut(person)}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-bold bg-sky-600 hover:bg-sky-700 text-white transition disabled:opacity-50 inline-flex items-center gap-1"
                        title="Record School Exit & notify parent"
                      >
                        <LogOut className="w-3 h-3" />
                        <span>Exit</span>
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB 4: ENROLLMENT & CONSENT */}
        {activeTab === 'enrollment' && isLeadership && (
          <FaceEnrollmentPanel
            isDark={isDark}
            students={roster.students}
            teachers={roster.teachers}
            onProfilesChanged={fetchDashboard}
          />
        )}

        {/* TAB 5: RECORDS, AUDIT TRAIL & POLICY SETTINGS */}
        {activeTab === 'records' && (
          <div className="space-y-6">
            <div className={`rounded-2xl border p-5 shadow-sm space-y-4 ${cardCls}`}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="font-bold text-base flex items-center gap-2">
                  <History className="w-5 h-5 text-brand-coral" />
                  Attendance Verification Records &amp; Audit Trail
                </h3>

                <div className="flex flex-wrap items-center gap-2">
                  {isLeadership && (
                    <select
                      aria-label="Record Type"
                      value={historyType}
                      onChange={(e) => setHistoryType(e.target.value)}
                      className={`px-3 py-1.5 rounded-xl border text-xs font-semibold outline-none ${inputCls}`}
                    >
                      <option value="student">Students</option>
                      <option value="teacher">Teachers</option>
                    </select>
                  )}

                  <select
                    aria-label="Filter Session"
                    value={historySession}
                    onChange={(e) => setHistorySession(e.target.value)}
                    className={`px-3 py-1.5 rounded-xl border text-xs font-semibold outline-none ${inputCls}`}
                  >
                    <option value="all">All Sessions</option>
                    <option value="Daily">Daily</option>
                    <option value="Morning">Morning</option>
                    <option value="Afternoon">Afternoon</option>
                  </select>

                  <select
                    aria-label="Filter Recognition Method"
                    value={historyMethod}
                    onChange={(e) => setHistoryMethod(e.target.value)}
                    className={`px-3 py-1.5 rounded-xl border text-xs font-semibold outline-none ${inputCls}`}
                  >
                    <option value="all">All Methods</option>
                    <option value="face_ai">AI Face Cam</option>
                    <option value="face_mobile">Mobile AI Cam</option>
                    <option value="manual">Manual Desk</option>
                    <option value="bulk">Class Sheet</option>
                  </select>

                  {isLeadership && (
                    <button
                      type="button"
                      onClick={handleExportLogs}
                      disabled={!historyRows.length}
                      className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-45 text-white text-xs font-bold flex items-center gap-1.5"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      Export Excel
                    </button>
                  )}
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs sm:text-sm">
                  <thead>
                    <tr className={`border-b text-[11px] uppercase ${mutedCls} ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
                      <th className="py-2.5 pr-3">Person</th>
                      <th className="py-2.5 pr-3">Session / Time</th>
                      <th className="py-2.5 pr-3">Method &amp; Confidence</th>
                      <th className="py-2.5 pr-3">Device / Camera</th>
                      <th className="py-2.5 pr-3">Status</th>
                      <th className="py-2.5 text-right">Audit</th>
                    </tr>
                  </thead>
                  <tbody>
                    {loadingHistory ? (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-xs">
                          Loading attendance logs...
                        </td>
                      </tr>
                    ) : historyRows.length === 0 ? (
                      <tr>
                        <td colSpan={6} className={`py-8 text-center text-xs ${mutedCls}`}>
                          No matching records for {selectedDate}.
                        </td>
                      </tr>
                    ) : (
                      historyRows.map((row) => {
                        const mInfo = METHOD_META[row.recognitionMethod] || METHOD_META.manual;
                        const isOpen = expandedAuditId === row._id;
                        return (
                          <React.Fragment key={row._id}>
                            <tr className={`border-b ${isDark ? 'border-slate-800/80' : 'border-slate-100'}`}>
                              <td className="py-3 pr-3">
                                <p className="font-bold">{row.name}</p>
                                <p className={`text-[11px] ${mutedCls}`}>{row.code} • {row.subtitle}</p>
                              </td>
                              <td className="py-3 pr-3">
                                <span className="font-semibold">{row.session}</span>
                                <p className={`text-[11px] ${mutedCls}`}>{row.checkInTime}</p>
                              </td>
                              <td className="py-3 pr-3">
                                <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${mInfo.cls}`}>
                                  {mInfo.label}
                                  {row.recognitionConfidence ? ` (${row.recognitionConfidence}%)` : ''}
                                </span>
                                {row.livenessVerified && (
                                  <p className="text-[10px] text-emerald-500 font-semibold mt-0.5">Liveness Checked</p>
                                )}
                              </td>
                              <td className={`py-3 pr-3 text-xs ${mutedCls}`}>
                                {row.deviceInfo?.label || row.markedByName || 'Desk'}
                              </td>
                              <td className="py-3 pr-3">
                                <span
                                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                                    row.status === 'Present'
                                      ? 'bg-emerald-500/15 text-emerald-500'
                                      : row.status === 'Late'
                                        ? 'bg-amber-500/15 text-amber-500'
                                        : 'bg-rose-500/15 text-rose-500'
                                  }`}
                                >
                                  {row.status}
                                </span>
                              </td>
                              <td className="py-3 text-right whitespace-nowrap space-x-1.5">
                                <button
                                  type="button"
                                  onClick={() => setExpandedAuditId(isOpen ? null : row._id)}
                                  className={`px-2 py-1 rounded-lg border text-[11px] font-semibold ${isDark ? 'border-slate-700 hover:bg-slate-800' : 'border-slate-200 hover:bg-slate-50'}`}
                                >
                                  Trail ({row.auditHistory?.length || 0})
                                </button>
                                {isLeadership && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setAuditModal({
                                        record: row,
                                        status: row.status,
                                        remarks: row.remarks || '',
                                        reason: ''
                                      })
                                    }
                                    className="px-2.5 py-1 rounded-lg bg-brand-coral/15 text-brand-coral hover:bg-brand-coral hover:text-white text-[11px] font-bold inline-flex items-center gap-1 transition"
                                  >
                                    <Edit3 className="w-3 h-3" />
                                    Edit
                                  </button>
                                )}
                              </td>
                            </tr>
                            {isOpen && (
                              <tr className={isDark ? 'bg-slate-950/60' : 'bg-orange-50/40'}>
                                <td colSpan={6} className="p-3 text-xs space-y-1.5">
                                  {(row.auditHistory || []).length === 0 ? (
                                    <span className={mutedCls}>No audit modifications logged.</span>
                                  ) : (
                                    row.auditHistory.map((h, i) => (
                                      <div key={i} className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-500/10 pb-1">
                                        <span>
                                          <strong>{h.action}</strong> ({h.previousStatus || 'None'} →{' '}
                                          <strong>{h.newStatus}</strong>) — <em>{h.reason}</em>
                                        </span>
                                        <span className={mutedCls}>
                                          By {h.changedByName || 'System'} ({h.changedByRole || 'staff'})
                                        </span>
                                      </div>
                                    ))
                                  )}
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Admin Camera & Privacy Policy Settings */}
            {isLeadership && (
              <form onSubmit={handleSavePolicy} className={`rounded-2xl border p-5 shadow-sm space-y-4 ${cardCls}`}>
                <h3 className="font-bold text-base flex items-center gap-2">
                  <Settings className="w-5 h-5 text-cyan-500" />
                  Camera &amp; Biometric Security Policy
                </h3>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs sm:text-sm">
                  <div>
                    <label className="block font-bold mb-1">
                      Min Match Confidence ({policyForm.minConfidenceThreshold}%)
                    </label>
                    <input
                      type="range"
                      min={60}
                      max={92}
                      value={policyForm.minConfidenceThreshold}
                      onChange={(e) =>
                        setPolicyForm((p) => ({ ...p, minConfidenceThreshold: Number(e.target.value) }))
                      }
                      className="w-full accent-brand-coral"
                    />
                  </div>

                  <div>
                    <label className="block font-bold mb-1">Late Cutoff Time</label>
                    <input
                      type="text"
                      value={policyForm.lateThresholdTime}
                      onChange={(e) => setPolicyForm((p) => ({ ...p, lateThresholdTime: e.target.value }))}
                      className={`w-full px-3 py-2 rounded-xl border outline-none ${inputCls}`}
                    />
                  </div>

                  <div>
                    <label className="block font-bold mb-1">Default Retention (Days)</label>
                    <input
                      type="number"
                      min={30}
                      max={1825}
                      value={policyForm.retentionDays}
                      onChange={(e) => setPolicyForm((p) => ({ ...p, retentionDays: Number(e.target.value) }))}
                      className={`w-full px-3 py-2 rounded-xl border outline-none ${inputCls}`}
                    />
                  </div>

                  <div className="flex flex-col justify-center gap-2">
                    <label className="flex items-center gap-2 font-semibold cursor-pointer">
                      <input
                        type="checkbox"
                        checked={policyForm.requireLiveness}
                        onChange={(e) => setPolicyForm((p) => ({ ...p, requireLiveness: e.target.checked }))}
                        className="rounded text-brand-coral"
                      />
                      Enforce Liveness Check
                    </label>
                    <label className="flex items-center gap-2 font-semibold cursor-pointer">
                      <input
                        type="checkbox"
                        checked={policyForm.allowMobileCamera}
                        onChange={(e) => setPolicyForm((p) => ({ ...p, allowMobileCamera: e.target.checked }))}
                        className="rounded text-brand-coral"
                      />
                      Allow Mobile AI Cameras
                    </label>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={savingPolicy}
                  className="px-5 py-2.5 rounded-xl bg-brand-coral hover:bg-orange-600 text-white text-xs sm:text-sm font-bold flex items-center gap-2"
                >
                  <Lock className="w-4 h-4" />
                  {savingPolicy ? 'Saving Policy...' : 'Save Security Policy'}
                </button>
              </form>
            )}
          </div>
        )}
      </div>

      {/* Audit Edit Modal */}
      {auditModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form onSubmit={handleSaveAuditEdit} className={`max-w-md w-full rounded-2xl border p-6 shadow-2xl space-y-4 ${cardCls}`}>
            <h3 className="font-bold text-lg">Audit Attendance Override</h3>
            <p className={`text-xs ${mutedCls}`}>
              Editing attendance for <strong>{auditModal.record.name}</strong> ({selectedDate}). Mandatory reason is permanently logged.
            </p>

            <div>
              <label className="block text-xs font-bold mb-1">Status</label>
              <select
                value={auditModal.status}
                onChange={(e) => setAuditModal((m) => ({ ...m, status: e.target.value }))}
                className={`w-full px-3 py-2 rounded-xl border text-sm font-semibold outline-none ${inputCls}`}
              >
                <option value="Present">Present</option>
                <option value="Late">Late</option>
                <option value="Absent">Absent</option>
                <option value="Leave">Leave</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold mb-1">Mandatory Audit Reason *</label>
              <input
                type="text"
                required
                minLength={3}
                value={auditModal.reason}
                onChange={(e) => setAuditModal((m) => ({ ...m, reason: e.target.value }))}
                placeholder="e.g. Parent submitted medical excuse"
                className={`w-full px-3 py-2 rounded-xl border text-sm outline-none ${inputCls}`}
              />
            </div>

            <div>
              <label className="block text-xs font-bold mb-1">Remarks</label>
              <input
                type="text"
                value={auditModal.remarks}
                onChange={(e) => setAuditModal((m) => ({ ...m, remarks: e.target.value }))}
                className={`w-full px-3 py-2 rounded-xl border text-sm outline-none ${inputCls}`}
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setAuditModal(null)}
                className="px-4 py-2 rounded-xl border text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-brand-coral hover:bg-orange-600 text-white text-xs font-bold"
              >
                Save Audit Log
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
