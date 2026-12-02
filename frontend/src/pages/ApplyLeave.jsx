import React, { useState, useEffect, useMemo } from 'react';
import { leaveApplicationAPI, uploadAPI } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useSchool } from '../context/SchoolContext.jsx';
import { getSocket } from '../services/socket.js';
import { Modal } from '../components/Modal.jsx';
import { EmptyState } from '../components/EmptyState.jsx';
import { formatDate } from '../utils/formatters.js';
import {
  FileText,
  Calendar,
  CalendarDays,
  Clock,
  CheckCircle2,
  XCircle,
  Hourglass,
  Upload,
  Paperclip,
  Trash2,
  Send,
  User,
  GraduationCap,
  Users,
  Eye,
  Sparkles,
  AlertCircle,
  ExternalLink
} from 'lucide-react';

const LEAVE_TYPES = [
  'Sick Leave',
  'Personal Leave',
  'Family Function',
  'Emergency Leave',
  'Other'
];

const getTodayISO = () => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const calculateTotalDays = (fromStr, toStr) => {
  if (!fromStr || !toStr) return 0;
  const fromMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fromStr);
  const toMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(toStr);
  if (!fromMatch || !toMatch) return 0;
  const start = Date.UTC(Number(fromMatch[1]), Number(fromMatch[2]) - 1, Number(fromMatch[3]));
  const end = Date.UTC(Number(toMatch[1]), Number(toMatch[2]) - 1, Number(toMatch[3]));
  if (end < start) return 0;
  return Math.floor((end - start) / (1000 * 60 * 60 * 24)) + 1;
};

const STATUS_BADGE = {
  Pending: {
    label: 'Pending',
    bg: 'bg-amber-50 text-amber-700 border-amber-200',
    icon: Hourglass
  },
  Approved: {
    label: 'Approved',
    bg: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    icon: CheckCircle2
  },
  Rejected: {
    label: 'Rejected',
    bg: 'bg-rose-50 text-rose-700 border-rose-200',
    icon: XCircle
  }
};

export const ApplyLeave = () => {
  const { user } = useAuth();
  const { showToast } = useSchool();

  const [studentInfo, setStudentInfo] = useState({
    studentName: user?.name || '',
    classGrade: '',
    section: '',
    rollNumber: '',
    parentName: ''
  });

  const [leaveType, setLeaveType] = useState('Sick Leave');
  const [fromDate, setFromDate] = useState(getTodayISO());
  const [toDate, setToDate] = useState(getTodayISO());
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [parentName, setParentName] = useState('');

  // Optional supporting document upload state
  const [uploadedDoc, setUploadedDoc] = useState({ url: '', name: '' });
  const [uploadingFile, setUploadingFile] = useState(false);

  // Submission & history state
  const [submitting, setSubmitting] = useState(false);
  const [successMessage, setSuccessMessage] = useState('');
  const [formError, setFormError] = useState('');

  const [applications, setApplications] = useState([]);
  const [loadingApps, setLoadingApps] = useState(true);
  const [statusFilter, setStatusFilter] = useState('All');
  const [selectedApplication, setSelectedApplication] = useState(null);

  const totalDays = useMemo(() => calculateTotalDays(fromDate, toDate), [fromDate, toDate]);

  const classSectionLabel = useMemo(() => {
    if (!studentInfo.classGrade) return 'Loading...';
    return studentInfo.section
      ? `${studentInfo.classGrade} - Section ${studentInfo.section}`
      : studentInfo.classGrade;
  }, [studentInfo.classGrade, studentInfo.section]);

  useEffect(() => {
    loadInitialData();
  }, []);

  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;

    const handleStatusUpdate = (updatedApp) => {
      if (!updatedApp?._id) return;
      setApplications((prev) =>
        prev.map((item) => (item._id === updatedApp._id ? updatedApp : item))
      );
      showToast(
        `Your leave application "${updatedApp.subject}" is now ${updatedApp.status}.`,
        updatedApp.status === 'Approved' ? 'success' : updatedApp.status === 'Rejected' ? 'error' : 'info',
        'Leave Status Updated'
      );
    };

    socket.on('leave_application_updated', handleStatusUpdate);
    return () => {
      socket.off('leave_application_updated', handleStatusUpdate);
    };
  }, []);

  const loadInitialData = async () => {
    setLoadingApps(true);
    try {
      const [infoRes, listRes] = await Promise.all([
        leaveApplicationAPI.getStudentInfo(),
        leaveApplicationAPI.getAll()
      ]);

      if (infoRes?.success && infoRes.data) {
        setStudentInfo(infoRes.data);
        if (infoRes.data.parentName) {
          setParentName((prev) => prev || infoRes.data.parentName);
        }
      }

      if (listRes?.success) {
        setApplications(listRes.data || []);
      }
    } catch (err) {
      showToast(err.message || 'Unable to load leave details', 'error');
    } finally {
      setLoadingApps(false);
    }
  };

  const handleFromDateChange = (val) => {
    setFromDate(val);
    setFormError('');
    if (toDate && val && val > toDate) {
      setToDate(val);
    }
  };

  const handleToDateChange = (val) => {
    setToDate(val);
    setFormError('');
  };

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 10 * 1024 * 1024) {
      showToast('Supporting document must be smaller than 10MB.', 'error');
      e.target.value = '';
      return;
    }

    setUploadingFile(true);
    try {
      const res = await uploadAPI.uploadFile(file);
      if (res?.success && res.data?.url) {
        setUploadedDoc({
          url: res.data.url,
          name: res.data.originalName || file.name
        });
        showToast('Supporting document uploaded successfully.', 'success');
      }
    } catch (err) {
      showToast(err.message || 'Failed to upload supporting document', 'error');
    } finally {
      setUploadingFile(false);
      e.target.value = '';
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError('');
    setSuccessMessage('');

    if (!fromDate || !toDate) {
      setFormError('Please select both Leave From Date and Leave To Date.');
      return;
    }

    if (totalDays < 1) {
      setFormError('Leave To Date cannot be earlier than Leave From Date.');
      return;
    }

    if (!subject.trim()) {
      setFormError('Please enter an Application Subject.');
      return;
    }

    if (!description.trim()) {
      setFormError('Please write your Application Description.');
      return;
    }

    if (!parentName.trim()) {
      setFormError('Please enter Parent/Guardian Name.');
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        leaveType,
        fromDate,
        toDate,
        subject: subject.trim(),
        description: description.trim(),
        parentName: parentName.trim(),
        documentUrl: uploadedDoc.url,
        documentName: uploadedDoc.name
      };

      const res = await leaveApplicationAPI.submit(payload);
      if (res?.success) {
        const msg = 'Your leave application has been submitted successfully.';
        setSuccessMessage(msg);
        showToast(msg, 'success', 'Application Submitted');

        if (res.data) {
          setApplications((prev) => [res.data, ...prev]);
        }

        // Reset form fields while keeping auto-filled student & parent info
        setLeaveType('Sick Leave');
        const today = getTodayISO();
        setFromDate(today);
        setToDate(today);
        setSubject('');
        setDescription('');
        setUploadedDoc({ url: '', name: '' });
      }
    } catch (err) {
      const errMsg = err.message || 'Failed to submit leave application.';
      setFormError(errMsg);
      showToast(errMsg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const stats = useMemo(() => {
    const total = applications.length;
    const pending = applications.filter((a) => a.status === 'Pending').length;
    const approved = applications.filter((a) => a.status === 'Approved').length;
    const rejected = applications.filter((a) => a.status === 'Rejected').length;
    return { total, pending, approved, rejected };
  }, [applications]);

  const filteredApplications = useMemo(() => {
    if (statusFilter === 'All') return applications;
    return applications.filter((a) => a.status === statusFilter);
  }, [applications, statusFilter]);

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      {/* ======================================================== */}
      {/* 1. PREMIUM HEADER BANNER                                 */}
      {/* ======================================================== */}
      <div className="bg-white rounded-3xl p-6 sm:p-7 border border-[#FEEAE1] shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#FFF0EB] border border-[#FEEAE1] text-[#FF5E3A] text-[10px] font-extrabold uppercase tracking-wider">
            <FileText className="w-3.5 h-3.5 text-[#FF5E3A]" />
            <span>Student Leave Portal</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#1E232F] tracking-tight">
            Apply for Leave
          </h1>
          <p className="text-xs sm:text-sm text-[#5A6272] max-w-2xl">
            Submit a formal leave application directly from your student dashboard and track approval status in real time.
          </p>
        </div>

        {/* Auto-filled Student Badge Summary */}
        <div className="flex flex-wrap items-center gap-3 bg-[#FFF6F2] px-4 py-3 rounded-2xl border border-[#FEEAE1] shrink-0">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#FF5E3A] to-[#E04826] text-white flex items-center justify-center font-black text-sm shadow-sm">
            {(studentInfo.studentName || user?.name || 'S').charAt(0).toUpperCase()}
          </div>
          <div>
            <div className="text-xs font-extrabold text-[#1E232F]">
              {studentInfo.studentName || user?.name || 'Student'}
            </div>
            <div className="text-[11px] font-semibold text-[#FF5E3A]">
              {classSectionLabel}
              {studentInfo.rollNumber ? ` • Roll #${studentInfo.rollNumber}` : ''}
            </div>
          </div>
        </div>
      </div>

      {/* ======================================================== */}
      {/* 2. STATUS KPI STRIP                                      */}
      {/* ======================================================== */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-2xl bg-white border border-[#FEEAE1] shadow-xs">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] font-bold text-[#5A6272] uppercase tracking-wider">Total Applied</span>
            <div className="w-8 h-8 rounded-xl bg-[#FFF0EB] text-[#FF5E3A] flex items-center justify-center">
              <FileText className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-black text-[#1E232F]">{stats.total}</div>
          <span className="text-[10px] text-[#5A6272] font-medium">All leave requests</span>
        </div>

        <div className="p-4 rounded-2xl bg-white border border-[#FEEAE1] shadow-xs">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] font-bold text-amber-600 uppercase tracking-wider">Pending</span>
            <div className="w-8 h-8 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
              <Hourglass className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-black text-[#1E232F]">{stats.pending}</div>
          <span className="text-[10px] text-[#5A6272] font-medium">Awaiting review</span>
        </div>

        <div className="p-4 rounded-2xl bg-white border border-[#FEEAE1] shadow-xs">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] font-bold text-emerald-600 uppercase tracking-wider">Approved</span>
            <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <CheckCircle2 className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-black text-[#1E232F]">{stats.approved}</div>
          <span className="text-[10px] text-[#5A6272] font-medium">Sanctioned leaves</span>
        </div>

        <div className="p-4 rounded-2xl bg-white border border-[#FEEAE1] shadow-xs">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] font-bold text-rose-600 uppercase tracking-wider">Rejected</span>
            <div className="w-8 h-8 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center">
              <XCircle className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-black text-[#1E232F]">{stats.rejected}</div>
          <span className="text-[10px] text-[#5A6272] font-medium">Declined requests</span>
        </div>
      </div>

      {/* ======================================================== */}
      {/* 3. MAIN GRID: FORM (LEFT) & SUBMITTED APPLICATIONS (RIGHT) */}
      {/* ======================================================== */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* LEFT COLUMN: LEAVE APPLICATION FORM */}
        <div className="xl:col-span-7 bg-white rounded-3xl p-6 sm:p-7 border border-[#FEEAE1] shadow-xs">
          <div className="flex items-center justify-between pb-4 mb-5 border-b border-[#FEEAE1]">
            <div>
              <h2 className="text-lg font-extrabold text-[#1E232F] flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#FF5E3A]" />
                <span>Leave Application Form</span>
              </h2>
              <p className="text-xs text-[#5A6272] mt-0.5">
                Student details are pre-filled automatically from your academic profile.
              </p>
            </div>
            <span className="px-3 py-1 rounded-full bg-[#FFF0EB] text-[#FF5E3A] border border-[#FEEAE1] text-[11px] font-bold">
              {totalDays} {totalDays === 1 ? 'Day' : 'Days'}
            </span>
          </div>

          {/* Success Banner */}
          {successMessage && (
            <div
              role="status"
              className="mb-5 p-4 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-start gap-3 text-emerald-800 animate-in fade-in"
            >
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
              <div className="flex-1 text-xs sm:text-sm font-bold">{successMessage}</div>
              <button
                type="button"
                onClick={() => setSuccessMessage('')}
                className="text-xs font-bold text-emerald-700 hover:text-emerald-900 cursor-pointer"
                aria-label="Dismiss success message"
              >
                ✕
              </button>
            </div>
          )}

          {/* Error Banner */}
          {formError && (
            <div
              role="alert"
              className="mb-5 p-4 rounded-2xl bg-rose-50 border border-rose-200 flex items-start gap-3 text-rose-700"
            >
              <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
              <div className="flex-1 text-xs sm:text-sm font-bold">{formError}</div>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-5">
            {/* Row 1: Auto-filled Student Name & Class & Section */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="leave-student-name"
                  className="block text-xs font-bold text-[#1E232F] uppercase tracking-wider mb-1.5"
                >
                  Student Name
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-[#FF5E3A] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="leave-student-name"
                    type="text"
                    readOnly
                    value={studentInfo.studentName || user?.name || ''}
                    className="w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-[#FEEAE1] rounded-xl text-xs sm:text-sm font-bold text-[#1E232F] cursor-not-allowed focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="leave-class-section"
                  className="block text-xs font-bold text-[#1E232F] uppercase tracking-wider mb-1.5"
                >
                  Class &amp; Section
                </label>
                <div className="relative">
                  <GraduationCap className="w-4 h-4 text-[#FF5E3A] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="leave-class-section"
                    type="text"
                    readOnly
                    value={classSectionLabel}
                    className="w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-[#FEEAE1] rounded-xl text-xs sm:text-sm font-bold text-[#1E232F] cursor-not-allowed focus:outline-none"
                  />
                </div>
              </div>
            </div>

            {/* Row 2: Leave Type & Parent/Guardian Name */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="leave-type"
                  className="block text-xs font-bold text-[#1E232F] uppercase tracking-wider mb-1.5"
                >
                  Leave Type *
                </label>
                <select
                  id="leave-type"
                  value={leaveType}
                  onChange={(e) => setLeaveType(e.target.value)}
                  required
                  className="w-full px-3.5 py-2.5 bg-[#FFF6F2] border border-[#FEEAE1] rounded-xl text-xs sm:text-sm font-bold text-[#1E232F] focus:outline-none focus:border-[#FF5E3A] focus:bg-white transition cursor-pointer"
                >
                  {LEAVE_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {type}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="leave-parent-name"
                  className="block text-xs font-bold text-[#1E232F] uppercase tracking-wider mb-1.5"
                >
                  Parent / Guardian Name *
                </label>
                <div className="relative">
                  <Users className="w-4 h-4 text-[#5A6272] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="leave-parent-name"
                    type="text"
                    required
                    maxLength={150}
                    value={parentName}
                    onChange={(e) => setParentName(e.target.value)}
                    placeholder="Enter parent or guardian full name"
                    className="w-full pl-10 pr-4 py-2.5 bg-[#FFF6F2] border border-[#FEEAE1] rounded-xl text-xs sm:text-sm text-[#1E232F] font-medium focus:outline-none focus:border-[#FF5E3A] focus:bg-white transition"
                  />
                </div>
              </div>
            </div>

            {/* Row 3: Leave From Date, Leave To Date, Total Leave Days (auto-calculated) */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label
                  htmlFor="leave-from-date"
                  className="block text-xs font-bold text-[#1E232F] uppercase tracking-wider mb-1.5"
                >
                  Leave From Date *
                </label>
                <input
                  id="leave-from-date"
                  type="date"
                  required
                  value={fromDate}
                  onChange={(e) => handleFromDateChange(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-[#FFF6F2] border border-[#FEEAE1] rounded-xl text-xs sm:text-sm font-bold text-[#1E232F] focus:outline-none focus:border-[#FF5E3A] focus:bg-white transition"
                />
              </div>

              <div>
                <label
                  htmlFor="leave-to-date"
                  className="block text-xs font-bold text-[#1E232F] uppercase tracking-wider mb-1.5"
                >
                  Leave To Date *
                </label>
                <input
                  id="leave-to-date"
                  type="date"
                  required
                  min={fromDate || undefined}
                  value={toDate}
                  onChange={(e) => handleToDateChange(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-[#FFF6F2] border border-[#FEEAE1] rounded-xl text-xs sm:text-sm font-bold text-[#1E232F] focus:outline-none focus:border-[#FF5E3A] focus:bg-white transition"
                />
              </div>

              <div>
                <label
                  htmlFor="leave-total-days"
                  className="block text-xs font-bold text-[#1E232F] uppercase tracking-wider mb-1.5"
                >
                  Total Leave Days
                </label>
                <div className="relative">
                  <CalendarDays className="w-4 h-4 text-[#FF5E3A] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="leave-total-days"
                    type="text"
                    readOnly
                    value={totalDays > 0 ? `${totalDays} ${totalDays === 1 ? 'Day' : 'Days'}` : 'Invalid range'}
                    className="w-full pl-10 pr-3.5 py-2.5 bg-[#FFF0EB] border border-[#FFD5C5] rounded-xl text-xs sm:text-sm font-black text-[#FF5E3A] cursor-default focus:outline-none"
                  />
                </div>
              </div>
            </div>

            {/* Application Subject */}
            <div>
              <label
                htmlFor="leave-subject"
                className="block text-xs font-bold text-[#1E232F] uppercase tracking-wider mb-1.5"
              >
                Application Subject *
              </label>
              <input
                id="leave-subject"
                type="text"
                required
                maxLength={200}
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="e.g. Application for 2 days sick leave due to viral fever"
                className="w-full px-4 py-2.5 bg-[#FFF6F2] border border-[#FEEAE1] rounded-xl text-xs sm:text-sm text-[#1E232F] font-medium focus:outline-none focus:border-[#FF5E3A] focus:bg-white transition"
              />
            </div>

            {/* Application Description (Large Textarea) */}
            <div>
              <label
                htmlFor="leave-description"
                className="block text-xs font-bold text-[#1E232F] uppercase tracking-wider mb-1.5"
              >
                Application Description *
              </label>
              <textarea
                id="leave-description"
                rows={6}
                required
                maxLength={4000}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Respected Class Teacher,&#10;I would like to request leave from school because..."
                className="w-full px-4 py-3 bg-[#FFF6F2] border border-[#FEEAE1] rounded-2xl text-xs sm:text-sm text-[#1E232F] leading-relaxed focus:outline-none focus:border-[#FF5E3A] focus:bg-white transition resize-y"
              />
              <div className="flex justify-between text-[11px] text-[#5A6272] mt-1">
                <span>Explain the reason and dates clearly</span>
                <span>{description.length}/4000</span>
              </div>
            </div>

            {/* Supporting Document Upload (Optional) */}
            <div>
              <label className="block text-xs font-bold text-[#1E232F] uppercase tracking-wider mb-1.5">
                Supporting Document Upload <span className="text-[#5A6272] font-medium normal-case">(Optional — Medical note, invitation, etc.)</span>
              </label>

              {!uploadedDoc.url ? (
                <label className="flex flex-col sm:flex-row items-center justify-between gap-3 p-4 rounded-2xl border-2 border-dashed border-[#FFD5C5] bg-[#FFF6F2]/70 hover:bg-[#FFF0EB] transition cursor-pointer">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-white border border-[#FEEAE1] text-[#FF5E3A] flex items-center justify-center shrink-0">
                      <Upload className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="text-xs font-extrabold text-[#1E232F]">
                        {uploadingFile ? 'Uploading document...' : 'Click to attach supporting document'}
                      </div>
                      <div className="text-[11px] text-[#5A6272]">
                        PDF, JPG, PNG, WEBP, DOC, DOCX, TXT (Max 10MB)
                      </div>
                    </div>
                  </div>
                  <span className="px-3.5 py-1.5 rounded-xl bg-white border border-[#FEEAE1] text-xs font-bold text-[#FF5E3A] shrink-0">
                    {uploadingFile ? 'Uploading...' : 'Browse File'}
                  </span>
                  <input
                    type="file"
                    accept=".jpg,.jpeg,.png,.webp,.pdf,.doc,.docx,.txt"
                    onChange={handleFileChange}
                    disabled={uploadingFile}
                    className="hidden"
                  />
                </label>
              ) : (
                <div className="flex items-center justify-between gap-3 p-3.5 rounded-2xl bg-emerald-50/70 border border-emerald-200">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Paperclip className="w-4 h-4 text-emerald-700 shrink-0" />
                    <span className="text-xs font-bold text-emerald-900 truncate">
                      {uploadedDoc.name || 'Attached Document'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <a
                      href={uploadedDoc.url}
                      target="_blank"
                      rel="noreferrer"
                      className="px-2.5 py-1 rounded-lg bg-white border border-emerald-200 text-[11px] font-bold text-emerald-700 hover:bg-emerald-100 transition inline-flex items-center gap-1"
                    >
                      <span>View</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                    <button
                      type="button"
                      onClick={() => setUploadedDoc({ url: '', name: '' })}
                      className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 transition cursor-pointer"
                      title="Remove document"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Submit Button */}
            <div className="pt-3 border-t border-[#FEEAE1] flex items-center justify-end">
              <button
                type="submit"
                disabled={submitting || uploadingFile}
                className="w-full sm:w-auto px-7 py-3.5 bg-gradient-to-r from-[#FF5E3A] to-[#E04826] hover:from-[#E04826] hover:to-[#C84222] text-white text-xs sm:text-sm font-extrabold rounded-2xl shadow-lg shadow-[#FF5E3A]/25 transition transform hover:-translate-y-0.5 flex items-center justify-center gap-2.5 cursor-pointer disabled:opacity-60 disabled:transform-none"
              >
                <Send className="w-4 h-4" />
                <span>{submitting ? 'Submitting Application...' : 'Submit Application'}</span>
              </button>
            </div>
          </form>
        </div>

        {/* RIGHT COLUMN: MY SUBMITTED LEAVE APPLICATIONS */}
        <div className="xl:col-span-5 bg-white rounded-3xl p-6 sm:p-7 border border-[#FEEAE1] shadow-xs space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#FEEAE1]">
            <div>
              <h2 className="text-lg font-extrabold text-[#1E232F]">My Leave Applications</h2>
              <p className="text-xs text-[#5A6272] mt-0.5">
                Track status of your submitted requests
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {['All', 'Pending', 'Approved', 'Rejected'].map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setStatusFilter(tab)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer border ${
                    statusFilter === tab
                      ? 'bg-[#FF5E3A] text-white border-[#FF5E3A]'
                      : 'bg-[#FFF6F2] text-[#5A6272] border-[#FEEAE1] hover:text-[#1E232F]'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>
          </div>

          {loadingApps ? (
            <div className="space-y-3">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-28 rounded-2xl bg-[#FFF6F2] animate-pulse border border-[#FEEAE1]" />
              ))}
            </div>
          ) : filteredApplications.length === 0 ? (
            <EmptyState
              icon={FileText}
              title={statusFilter === 'All' ? 'No leave applications yet' : `No ${statusFilter.toLowerCase()} applications`}
              description="Submitted leave applications and their approval status (Pending, Approved, or Rejected) will appear here."
            />
          ) : (
            <div className="space-y-3.5 max-h-[760px] overflow-y-auto pr-1">
              {filteredApplications.map((app) => {
                const badge = STATUS_BADGE[app.status] || STATUS_BADGE.Pending;
                const StatusIcon = badge.icon;

                return (
                  <div
                    key={app._id}
                    className="p-4 rounded-2xl bg-[#FFF6F2]/70 hover:bg-white border border-[#FEEAE1] hover:border-[#FF5E3A] transition-all duration-200 space-y-2.5 group"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <span className="inline-block px-2 py-0.5 rounded-md bg-white border border-[#FEEAE1] text-[10px] font-extrabold text-[#FF5E3A] uppercase tracking-wider">
                          {app.leaveType}
                        </span>
                        <h3 className="text-sm font-extrabold text-[#1E232F] mt-1.5 line-clamp-1 group-hover:text-[#FF5E3A] transition">
                          {app.subject}
                        </h3>
                      </div>

                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-extrabold border shrink-0 ${badge.bg}`}
                      >
                        <StatusIcon className="w-3.5 h-3.5" />
                        <span>{badge.label}</span>
                      </span>
                    </div>

                    <p className="text-xs text-[#5A6272] line-clamp-2 leading-relaxed">
                      {app.description}
                    </p>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#FEEAE1] text-[11px] text-[#5A6272]">
                      <div className="flex items-center gap-3">
                        <span className="inline-flex items-center gap-1 font-bold text-[#1E232F]">
                          <Calendar className="w-3.5 h-3.5 text-[#FF5E3A]" />
                          {formatDate(app.fromDate)} &rarr; {formatDate(app.toDate)}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-white border border-[#FEEAE1] font-bold text-[#FF5E3A]">
                          {app.totalDays} {app.totalDays === 1 ? 'Day' : 'Days'}
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => setSelectedApplication(app)}
                        className="inline-flex items-center gap-1 font-bold text-[#FF5E3A] hover:text-[#E04826] cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>View</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* ======================================================== */}
      {/* 4. APPLICATION DETAIL MODAL                              */}
      {/* ======================================================== */}
      {selectedApplication && (
        <Modal
          isOpen={!!selectedApplication}
          onClose={() => setSelectedApplication(null)}
          title="Leave Application Details"
          maxWidth="max-w-xl"
        >
          {(() => {
            const badge = STATUS_BADGE[selectedApplication.status] || STATUS_BADGE.Pending;
            const StatusIcon = badge.icon;
            return (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="px-3 py-1 rounded-full bg-[#FFF0EB] text-[#FF5E3A] border border-[#FEEAE1] text-xs font-extrabold">
                    {selectedApplication.leaveType}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-extrabold border ${badge.bg}`}
                  >
                    <StatusIcon className="w-3.5 h-3.5" />
                    <span>Status: {badge.label}</span>
                  </span>
                </div>

                <h3 className="text-lg font-extrabold text-[#1E232F]">
                  {selectedApplication.subject}
                </h3>

                <div className="grid grid-cols-2 gap-3 p-4 rounded-2xl bg-[#FFF6F2] border border-[#FEEAE1] text-xs">
                  <div>
                    <span className="text-[#5A6272] block">Student</span>
                    <span className="font-bold text-[#1E232F]">{selectedApplication.studentName}</span>
                  </div>
                  <div>
                    <span className="text-[#5A6272] block">Class &amp; Section</span>
                    <span className="font-bold text-[#1E232F]">
                      {selectedApplication.classGrade}
                      {selectedApplication.section ? ` - Section ${selectedApplication.section}` : ''}
                    </span>
                  </div>
                  <div>
                    <span className="text-[#5A6272] block">Leave Dates</span>
                    <span className="font-bold text-[#1E232F]">
                      {formatDate(selectedApplication.fromDate)} to {formatDate(selectedApplication.toDate)}
                    </span>
                  </div>
                  <div>
                    <span className="text-[#5A6272] block">Total Days</span>
                    <span className="font-bold text-[#FF5E3A]">
                      {selectedApplication.totalDays} {selectedApplication.totalDays === 1 ? 'Day' : 'Days'}
                    </span>
                  </div>
                  <div>
                    <span className="text-[#5A6272] block">Parent / Guardian</span>
                    <span className="font-bold text-[#1E232F]">{selectedApplication.parentName}</span>
                  </div>
                  <div>
                    <span className="text-[#5A6272] block">Submitted On</span>
                    <span className="font-bold text-[#1E232F]">{formatDate(selectedApplication.createdAt)}</span>
                  </div>
                </div>

                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 text-xs sm:text-sm text-[#1E232F] leading-relaxed whitespace-pre-line">
                  {selectedApplication.description}
                </div>

                {selectedApplication.documentUrl && (
                  <div className="flex items-center justify-between p-3 rounded-xl bg-[#FFF0EB] border border-[#FEEAE1] text-xs">
                    <span className="font-bold text-[#1E232F] flex items-center gap-2 truncate">
                      <Paperclip className="w-4 h-4 text-[#FF5E3A] shrink-0" />
                      <span className="truncate">{selectedApplication.documentName || 'Supporting Document'}</span>
                    </span>
                    <a
                      href={selectedApplication.documentUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="px-3 py-1 rounded-lg bg-white border border-[#FEEAE1] text-[#FF5E3A] font-bold hover:bg-[#FF5E3A] hover:text-white transition shrink-0"
                    >
                      Open File
                    </a>
                  </div>
                )}

                {selectedApplication.remarks && (
                  <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                    <span className="font-extrabold block mb-0.5">Reviewer Remarks:</span>
                    <span>{selectedApplication.remarks}</span>
                  </div>
                )}

                <div className="flex justify-end pt-2 border-t border-[#FEEAE1]">
                  <button
                    type="button"
                    onClick={() => setSelectedApplication(null)}
                    className="px-5 py-2 bg-[#FF5E3A] hover:bg-[#E04826] text-white rounded-xl text-xs font-bold transition cursor-pointer"
                  >
                    Close
                  </button>
                </div>
              </div>
            );
          })()}
        </Modal>
      )}
    </div>
  );
};

export default ApplyLeave;
