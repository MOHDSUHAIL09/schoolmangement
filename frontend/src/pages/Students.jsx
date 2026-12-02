import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { studentAPI, userAPI, transportAPI, attendanceAPI, feeAPI } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useSchool } from '../context/SchoolContext.jsx';
import { DataTable } from '../components/DataTable.jsx';
import { StatusBadge } from '../components/StatusBadge.jsx';
import { Modal } from '../components/Modal.jsx';
import { ConfirmDialog } from '../components/ConfirmDialog.jsx';
import { Loader } from '../components/Loader.jsx';
import { formatDate, formatCurrency } from '../utils/formatters.js';
import {
  GraduationCap,
  Plus,
  Eye,
  Pencil,
  Trash2,
  Printer,
  Bus,
  Phone,
  Mail,
  MapPin,
  UserPlus,
  X,
  CheckCircle2,
  Users,
  UserCheck,
  RotateCcw,
  CalendarCheck,
  CreditCard,
  ShieldCheck
} from 'lucide-react';

const DEFAULT_FORM = {
  name: '',
  dateOfBirth: '2010-01-01',
  gender: 'Male',
  email: '',
  phone: '',
  address: '',
  classGrade: 'Class 10',
  section: 'A',
  rollNumber: '',
  admissionNumber: '',
  parentIds: [],
  routeId: '',
  status: 'Active',
  profileImage: ''
};

const StudentAvatar = ({ student, size = 'md' }) => {
  const [imgError, setImgError] = useState(false);
  const name = student?.name || 'Student';
  const initials = name
    .trim()
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const sizeClass = size === 'lg' ? 'w-20 h-20 rounded-2xl text-xl' : 'w-10 h-10 rounded-full text-xs';

  if (student?.profileImage && !imgError) {
    return (
      <img
        src={student.profileImage}
        alt={name}
        onError={() => setImgError(true)}
        className={`${sizeClass} object-cover border border-slate-200 shrink-0 shadow-xs`}
      />
    );
  }

  return (
    <div
      className={`${sizeClass} bg-gradient-to-br from-[#0F172A] to-[#1E293B] text-white font-black flex items-center justify-center border border-slate-700 shrink-0 shadow-xs`}
    >
      {initials || 'ST'}
    </div>
  );
};

export const Students = () => {
  const { role } = useAuth();
  const { showToast } = useSchool();

  const canManageRoster = ['super_admin', 'admin', 'principal'].includes(role);
  const canEditStudent = ['super_admin', 'admin', 'principal', 'teacher'].includes(role);
  const canViewFees = ['super_admin', 'admin', 'principal'].includes(role);

  const [students, setStudents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedClass, setSelectedClass] = useState('');
  const [selectedSection, setSelectedSection] = useState('');
  const [selectedStatus, setSelectedStatus] = useState('');
  const [guardianFilter, setGuardianFilter] = useState('all'); // 'all' | 'linked' | 'unassigned'

  // Dropdown options
  const [classesList, setClassesList] = useState([]);
  const [sectionsList, setSectionsList] = useState(['A', 'B', 'C', 'D']);
  const [parentsList, setParentsList] = useState([]);
  const [routesList, setRoutesList] = useState([]);

  // Add / Edit modal
  const [isFormModalOpen, setIsFormModalOpen] = useState(false);
  const [editingStudent, setEditingStudent] = useState(null);
  const [formData, setFormData] = useState(DEFAULT_FORM);
  const [submitting, setSubmitting] = useState(false);

  // View profile modal + live snapshot
  const [isViewModalOpen, setIsViewModalOpen] = useState(false);
  const [selectedStudent, setSelectedStudent] = useState(null);
  const [studentSnapshot, setStudentSnapshot] = useState({ loading: false, attendance: null, pendingFees: 0, totalFees: 0 });

  // Delete confirm
  const [deleteConfirm, setDeleteConfirm] = useState({ isOpen: false, id: null, name: '' });

  // Inline new parent sub-form
  const [showNewParentForm, setShowNewParentForm] = useState(false);
  const [newParentData, setNewParentData] = useState({
    name: '',
    email: '',
    phone: '',
    password: 'Parent@123'
  });
  const [creatingParent, setCreatingParent] = useState(false);

  useEffect(() => {
    fetchMeta();
  }, []);

  useEffect(() => {
    fetchStudents();
  }, [selectedClass, selectedSection, selectedStatus]);

  const fetchMeta = async () => {
    try {
      const [metaRes, parentRes, routeRes] = await Promise.all([
        studentAPI.getClassesMeta(),
        userAPI.getParents().catch(() => ({ success: false })),
        transportAPI.getAll().catch(() => ({ success: false }))
      ]);

      if (metaRes.success) {
        setClassesList(metaRes.data.classes || []);
        setSectionsList(metaRes.data.sections?.length ? metaRes.data.sections : ['A', 'B', 'C', 'D']);
      }
      if (parentRes.success) {
        setParentsList(parentRes.data || []);
      }
      if (routeRes.success) {
        setRoutesList(routeRes.data || []);
      }
    } catch (err) {
      console.warn('Meta fetch error:', err);
    }
  };

  const fetchStudents = async () => {
    setLoading(true);
    try {
      const res = await studentAPI.getAll({
        classGrade: selectedClass,
        section: selectedSection,
        status: selectedStatus,
        limit: 500
      });
      if (res.success) {
        setStudents(res.data.students || []);
      }
    } catch (err) {
      showToast(err.message, 'error', 'Error Loading Students');
    } finally {
      setLoading(false);
    }
  };

  const resetFilters = () => {
    setSelectedClass('');
    setSelectedSection('');
    setSelectedStatus('');
    setGuardianFilter('all');
  };

  const handleOpenAdd = () => {
    setEditingStudent(null);
    setFormData({
      ...DEFAULT_FORM,
      classGrade: selectedClass || 'Class 10',
      section: selectedSection || 'A',
      rollNumber: String(students.length + 101),
      admissionNumber: `ADM-${Date.now().toString().slice(-5)}`,
      parentIds: []
    });
    setShowNewParentForm(false);
    setNewParentData({ name: '', email: '', phone: '', password: 'Parent@123' });
    setIsFormModalOpen(true);
  };

  const handleOpenEdit = (student) => {
    setEditingStudent(student);
    const dob = student.dateOfBirth ? new Date(student.dateOfBirth).toISOString().slice(0, 10) : '2010-01-01';
    setFormData({
      name: student.name || '',
      dateOfBirth: dob,
      gender: student.gender || 'Male',
      email: student.email || '',
      phone: student.phone || '',
      address: student.address || '',
      classGrade: student.classGrade || 'Class 10',
      section: student.section || 'A',
      rollNumber: student.rollNumber || '',
      admissionNumber: student.admissionNumber || '',
      parentIds: (student.parentIds || []).map((p) => p?._id || p).filter(Boolean),
      routeId: student.routeId?._id || student.routeId || '',
      status: student.status || 'Active',
      profileImage: student.profileImage || ''
    });
    setShowNewParentForm(false);
    setIsFormModalOpen(true);
  };

  const handleOpenView = async (student) => {
    setSelectedStudent(student);
    setIsViewModalOpen(true);
    setStudentSnapshot({ loading: true, attendance: null, pendingFees: 0, totalFees: 0 });
    try {
      const now = new Date();
      const [attRes, feeRes] = await Promise.all([
        attendanceAPI.getStudentSummary(student._id, { month: now.getMonth() + 1, year: now.getFullYear() }).catch(() => null),
        canViewFees ? feeAPI.getAll({ studentId: student._id }).catch(() => null) : Promise.resolve(null)
      ]);
      const fees = feeRes?.data?.fees || [];
      const totalFees = fees.reduce((s, f) => s + (Number(f.totalAmount) || 0), 0);
      const pendingFees = fees
        .filter((f) => f.status !== 'Paid')
        .reduce((s, f) => s + Math.max(0, Number(f.remainingAmount ?? ((f.totalAmount || 0) - (f.paidAmount || 0)))), 0);
      setStudentSnapshot({
        loading: false,
        attendance: attRes?.data?.annualTotals || attRes?.data?.summary || null,
        pendingFees,
        totalFees
      });
    } catch {
      setStudentSnapshot({ loading: false, attendance: null, pendingFees: 0, totalFees: 0 });
    }
  };

  const handleCreateParent = async () => {
    if (!newParentData.name.trim() || !newParentData.email.trim()) {
      showToast('Parent name and email are required.', 'error', 'Validation');
      return;
    }
    setCreatingParent(true);
    try {
      const res = await userAPI.create({
        name: newParentData.name.trim(),
        email: newParentData.email.trim(),
        phone: newParentData.phone.trim(),
        password: newParentData.password || 'Parent@123',
        role: 'parent'
      });
      if (res.success) {
        const created = res.data?.user || res.data;
        const parentRes = await userAPI.getParents();
        if (parentRes.success) {
          setParentsList(parentRes.data || []);
          const newP = (parentRes.data || []).find((p) => p.email === newParentData.email.trim().toLowerCase());
          const newId = newP?._id || created?._id;
          if (newId) {
            setFormData((prev) => ({ ...prev, parentIds: [newId] }));
          }
        }
        showToast(`Parent "${newParentData.name}" created & linked!`, 'success', 'Parent Added');
        setShowNewParentForm(false);
        setNewParentData({ name: '', email: '', phone: '', password: 'Parent@123' });
      }
    } catch (err) {
      showToast(err.message, 'error', 'Parent Creation Failed');
    } finally {
      setCreatingParent(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const payload = {
        ...formData,
        parentIds: (formData.parentIds || []).filter(Boolean),
        routeId: formData.routeId || null
      };

      const res = editingStudent
        ? await studentAPI.update(editingStudent._id, payload)
        : await studentAPI.create(payload);

      if (res.success) {
        showToast(
          editingStudent ? 'Student record updated successfully' : 'Student registered successfully',
          'success',
          'Saved'
        );
        setIsFormModalOpen(false);
        fetchStudents();
      }
    } catch (err) {
      showToast(err.message, 'error', 'Submission Failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteConfirm.id) return;
    try {
      const res = await studentAPI.delete(deleteConfirm.id);
      if (res.success) {
        showToast('Student removed from system', 'success');
        setDeleteConfirm({ isOpen: false, id: null, name: '' });
        fetchStudents();
      }
    } catch (err) {
      showToast(err.message, 'error', 'Delete Failed');
    }
  };

  const displayedStudents = students.filter((s) => {
    if (guardianFilter === 'linked') return (s.parentIds?.length || 0) > 0;
    if (guardianFilter === 'unassigned') return (s.parentIds?.length || 0) === 0;
    return true;
  });

  const activeCount = students.filter((s) => (s.status || 'Active') === 'Active').length;
  const linkedCount = students.filter((s) => (s.parentIds?.length || 0) > 0).length;
  const transportCount = students.filter((s) => Boolean(s.routeId)).length;
  const hasFilters = Boolean(selectedClass || selectedSection || selectedStatus || guardianFilter !== 'all');

  const columns = [
    {
      header: 'Student Name',
      accessor: 'name',
      sortable: true,
      render: (row) => (
        <div className="flex items-center gap-2.5">
          <StudentAvatar student={row} />
          <div className="min-w-0">
            <div className="font-bold text-slate-900 truncate max-w-[140px]">{row.name}</div>
            <div className="text-[11px] text-slate-500 font-mono truncate max-w-[145px]">
              {row.studentId} &bull; {row.admissionNumber}
            </div>
          </div>
        </div>
      )
    },
    {
      header: 'Class / Sec',
      accessor: 'classGrade',
      sortable: true,
      render: (row) => (
        <span className="font-semibold text-slate-800 px-2 py-0.5 rounded-lg bg-slate-100 border border-slate-200 text-xs">
          {row.classGrade} - {row.section}
        </span>
      )
    },
    {
      header: 'Roll',
      accessor: 'rollNumber',
      sortable: true,
      render: (row) => <span className="font-mono text-slate-900 font-bold">{row.rollNumber}</span>
    },
    {
      header: 'Parent Contact',
      accessor: 'parent',
      render: (row) => {
        const parent = row.parentIds?.[0];
        return parent ? (
          <div className="max-w-[140px]">
            <div className="font-semibold text-slate-900 text-xs flex items-center gap-1 truncate">
              <span className="truncate">{parent.name}</span>
              {row.parentIds.length > 1 && (
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#FFF0EB] text-[#FF5E3A] font-bold shrink-0">
                  +{row.parentIds.length - 1}
                </span>
              )}
            </div>
            <div className="text-[11px] text-slate-500 truncate">{parent.phone || parent.email}</div>
          </div>
        ) : (
          <span className="text-xs text-amber-700 bg-amber-50 px-2 py-0.5 rounded-md border border-amber-200 font-medium">
            Unassigned
          </span>
        );
      }
    },
    {
      header: 'Transport',
      accessor: 'routeId',
      render: (row) =>
        row.routeId?.routeName ? (
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 bg-slate-100 px-2 py-0.5 rounded-lg border border-slate-200">
            <Bus className="w-3.5 h-3.5 text-[#FF5E3A] shrink-0" />
            <span className="truncate max-w-[100px]">{row.routeId.routeName}</span>
          </span>
        ) : (
          <span className="text-xs text-slate-400">Self</span>
        )
    },
    {
      header: 'Status',
      accessor: 'status',
      sortable: true,
      render: (row) => <StatusBadge status={row.status || 'Active'} />
    },
    {
      header: 'Actions',
      render: (row) => (
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => handleOpenView(row)}
            className="p-1.5 rounded-lg bg-slate-100 hover:bg-[#FFF0EB] text-slate-600 hover:text-[#FF5E3A] transition cursor-pointer"
            title="View Profile"
          >
            <Eye className="w-4 h-4" />
          </button>
          {canEditStudent && (
            <button
              type="button"
              onClick={() => handleOpenEdit(row)}
              className="p-1.5 rounded-lg bg-slate-100 hover:bg-[#FFF0EB] text-slate-600 hover:text-[#FF5E3A] transition cursor-pointer"
              title="Edit Student"
            >
              <Pencil className="w-4 h-4" />
            </button>
          )}
          {canManageRoster && (
            <button
              type="button"
              onClick={() => setDeleteConfirm({ isOpen: true, id: row._id, name: row.name })}
              className="p-1.5 rounded-lg bg-slate-100 hover:bg-red-50 text-slate-500 hover:text-red-600 transition cursor-pointer"
              title="Delete Record"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
        </div>
      )
    }
  ];

  const formatExportRows = (rows) =>
    rows.map((s) => ({
      'Student ID': s.studentId || '',
      'Admission No': s.admissionNumber || '',
      'Student Name': s.name || '',
      Class: s.classGrade || '',
      Section: s.section || '',
      'Roll No': s.rollNumber || '',
      Gender: s.gender || '',
      Email: s.email || '-',
      Phone: s.phone || '-',
      'Parent Name': s.parentIds?.[0]?.name || 'Unassigned',
      'Parent Contact': s.parentIds?.[0]?.phone || s.parentIds?.[0]?.email || '-',
      'Transport Route': s.routeId?.routeName || 'Self',
      Status: s.status || 'Active'
    }));

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight flex items-center gap-2.5">
            <GraduationCap className="w-7 h-7 text-[#FF5E3A] shrink-0" />
            <span>Student Information Directory</span>
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            Browse, admit, edit, and manage student profiles, guardian contacts, and bus routes.
          </p>
        </div>

        {canManageRoster && (
          <button
            type="button"
            onClick={handleOpenAdd}
            className="flex items-center gap-2 px-4 py-2.5 bg-[#FF5E3A] hover:bg-[#E04826] text-white font-bold text-xs sm:text-sm rounded-xl shadow-md shadow-[#FF5E3A]/25 transition duration-150 self-start sm:self-auto whitespace-nowrap cursor-pointer shrink-0"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>Admit New Student</span>
          </button>
        )}
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={resetFilters}
          className="text-left bg-gradient-to-br from-[#0F172A] to-[#1E293B] text-white p-4 rounded-2xl border border-slate-800 shadow-sm hover:shadow-md transition cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-300">
            <span>Total Filtered</span>
            <GraduationCap className="w-4 h-4 text-[#FF5E3A]" />
          </div>
          <div className="text-2xl font-black mt-2">{students.length}</div>
          <div className="text-[11px] text-slate-400 mt-0.5">Click to show all</div>
        </button>

        <button
          type="button"
          onClick={() => setSelectedStatus(selectedStatus === 'Active' ? '' : 'Active')}
          className="text-left bg-white p-4 rounded-2xl border border-[#FFD5C5] shadow-xs hover:border-[#FF5E3A] transition cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-500">
            <span>Active Learners</span>
            <UserCheck className="w-4 h-4 text-[#FF5E3A]" />
          </div>
          <div className="text-2xl font-black text-slate-900 mt-2">{activeCount}</div>
          <div className="text-[11px] text-[#FF5E3A] font-semibold mt-0.5">
            {students.length > 0 ? Math.round((activeCount / students.length) * 100) : 0}% Active status
          </div>
        </button>

        <button
          type="button"
          onClick={() => setGuardianFilter(guardianFilter === 'unassigned' ? 'all' : 'unassigned')}
          className={`text-left p-4 rounded-2xl border shadow-xs transition cursor-pointer ${
            guardianFilter === 'unassigned'
              ? 'bg-[#FFF0EB] border-[#FF5E3A]'
              : 'bg-white border-slate-200 hover:border-[#FF5E3A]'
          }`}
        >
          <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-500">
            <span>Guardian Linked</span>
            <Users className="w-4 h-4 text-[#FF5E3A]" />
          </div>
          <div className="text-2xl font-black text-slate-900 mt-2">
            {linkedCount} / {students.length}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {students.length - linkedCount} unassigned (click to filter)
          </div>
        </button>

        <div className="bg-gradient-to-br from-[#FF5E3A] to-[#E04826] text-white p-4 rounded-2xl border border-[#FF8C70]/40 shadow-sm">
          <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-orange-100">
            <span>Bus Transport</span>
            <Bus className="w-4 h-4 text-white" />
          </div>
          <div className="text-2xl font-black mt-2">{transportCount}</div>
          <div className="text-[11px] text-orange-100 mt-0.5">{routesList.length} routes available</div>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="flex flex-wrap items-center gap-3">
        <select
          value={selectedClass}
          onChange={(e) => setSelectedClass(e.target.value)}
          className="bg-white border border-slate-200 rounded-xl px-3.5 py-2 text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#FF5E3A]/20 focus:border-[#FF5E3A] shadow-xs cursor-pointer"
        >
          <option value="">All Classes</option>
          {classesList.map((cls) => (
            <option key={cls} value={cls}>
              {cls}
            </option>
          ))}
        </select>

        <select
          value={selectedSection}
          onChange={(e) => setSelectedSection(e.target.value)}
          className="bg-white border border-slate-200 rounded-xl px-3.5 py-2 text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#FF5E3A]/20 focus:border-[#FF5E3A] shadow-xs cursor-pointer"
        >
          <option value="">All Sections</option>
          {sectionsList.map((sec) => (
            <option key={sec} value={sec}>
              Section {sec}
            </option>
          ))}
        </select>

        <select
          value={selectedStatus}
          onChange={(e) => setSelectedStatus(e.target.value)}
          className="bg-white border border-slate-200 rounded-xl px-3.5 py-2 text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#FF5E3A]/20 focus:border-[#FF5E3A] shadow-xs cursor-pointer"
        >
          <option value="">All Statuses</option>
          {['Active', 'Inactive', 'Suspended', 'Graduated'].map((st) => (
            <option key={st} value={st}>
              {st}
            </option>
          ))}
        </select>

        {hasFilters && (
          <button
            type="button"
            onClick={resetFilters}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#FFF0EB] hover:bg-[#FFE4D9] text-[#FF5E3A] border border-[#FFD5C5] text-xs font-bold transition cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset Filters</span>
          </button>
        )}
      </div>

      {/* Data Table / Loading State */}
      {loading ? (
        <div className="p-12 bg-white rounded-2xl border border-slate-200 shadow-xs">
          <Loader message="Loading student directory..." />
        </div>
      ) : (
        <DataTable
          columns={columns}
          data={displayedStudents}
          searchPlaceholder="Search by name, ID, roll, or parent..."
          exportFileName="Students_Roster"
          exportFormatter={formatExportRows}
        />
      )}

      {/* Unified Admit / Edit Student Modal */}
      <Modal
        isOpen={isFormModalOpen}
        onClose={() => setIsFormModalOpen(false)}
        title={editingStudent ? `Edit Student: ${editingStudent.name}` : 'Admit New Student'}
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Full Legal Name *
              </label>
              <input
                type="text"
                required
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                placeholder="Student Full Name"
                pattern="^[a-zA-Z0-9\s.,'\-]{2,80}$"
                title="Student name must be 2 to 80 characters containing only letters, numbers, and basic punctuation."
                className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#FF5E3A]/20 focus:border-[#FF5E3A] transition"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Admission Number *
              </label>
              <input
                type="text"
                required
                value={formData.admissionNumber}
                onChange={(e) => setFormData({ ...formData, admissionNumber: e.target.value })}
                placeholder="ADM-2026-001"
                className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2 text-sm font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#FF5E3A]/20 focus:border-[#FF5E3A] transition"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Date of Birth *
              </label>
              <input
                type="date"
                required
                value={formData.dateOfBirth}
                onChange={(e) => setFormData({ ...formData, dateOfBirth: e.target.value })}
                className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#FF5E3A]/20 focus:border-[#FF5E3A] transition"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">Gender</label>
              <select
                value={formData.gender}
                onChange={(e) => setFormData({ ...formData, gender: e.target.value })}
                className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#FF5E3A]/20 focus:border-[#FF5E3A] transition"
              >
                <option value="Male">Male</option>
                <option value="Female">Female</option>
                <option value="Other">Other</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Class Grade *
              </label>
              <select
                value={formData.classGrade}
                onChange={(e) => setFormData({ ...formData, classGrade: e.target.value })}
                className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#FF5E3A]/20 focus:border-[#FF5E3A] transition"
              >
                {classesList.map((cls) => (
                  <option key={cls} value={cls}>
                    {cls}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Section *
              </label>
              <select
                value={formData.section}
                onChange={(e) => setFormData({ ...formData, section: e.target.value })}
                className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#FF5E3A]/20 focus:border-[#FF5E3A] transition"
              >
                {sectionsList.map((sec) => (
                  <option key={sec} value={sec}>
                    Section {sec}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Roll Number *
              </label>
              <input
                type="text"
                required
                value={formData.rollNumber}
                onChange={(e) => setFormData({ ...formData, rollNumber: e.target.value })}
                placeholder="e.g. 101"
                pattern="^[a-zA-Z0-9\-_]{1,20}$"
                title="Roll number must be alphanumeric (e.g. 101, A-12)."
                className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2 text-sm font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#FF5E3A]/20 focus:border-[#FF5E3A] transition"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">Status</label>
              <select
                value={formData.status}
                onChange={(e) => setFormData({ ...formData, status: e.target.value })}
                className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#FF5E3A]/20 focus:border-[#FF5E3A] transition"
              >
                <option value="Active">Active</option>
                <option value="Inactive">Inactive</option>
                <option value="Suspended">Suspended</option>
                <option value="Graduated">Graduated</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Student Email
              </label>
              <input
                type="email"
                value={formData.email}
                onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                placeholder="student@schoolsphere.com"
                className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#FF5E3A]/20 focus:border-[#FF5E3A] transition"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Student Phone
              </label>
              <input
                type="tel"
                value={formData.phone}
                onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                placeholder="+1 (555) 400-0001"
                className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#FF5E3A]/20 focus:border-[#FF5E3A] transition"
              />
            </div>

            <div className="sm:col-span-2">
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                  Link Parent / Guardian
                </label>
                {canManageRoster && (
                  <button
                    type="button"
                    onClick={() => setShowNewParentForm((v) => !v)}
                    className={`flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-lg border transition cursor-pointer ${
                      showNewParentForm
                        ? 'bg-red-50 text-red-600 border-red-200 hover:bg-red-100'
                        : 'bg-[#FFF0EB] text-[#FF5E3A] border-[#FFD5C5] hover:bg-[#FFE3D8]'
                    }`}
                  >
                    {showNewParentForm ? (
                      <>
                        <X className="w-3.5 h-3.5" /> Cancel
                      </>
                    ) : (
                      <>
                        <UserPlus className="w-3.5 h-3.5" /> + New Parent
                      </>
                    )}
                  </button>
                )}
              </div>

              {!showNewParentForm && (
                <select
                  value={formData.parentIds[0] || ''}
                  onChange={(e) =>
                    setFormData({
                      ...formData,
                      parentIds: e.target.value ? [e.target.value] : []
                    })
                  }
                  className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#FF5E3A]/20 focus:border-[#FF5E3A] transition"
                >
                  <option value="">Unassigned (Select Existing Parent Account)</option>
                  {parentsList.map((p) => (
                    <option key={p._id} value={p._id}>
                      {p.name} — {p.email}
                    </option>
                  ))}
                </select>
              )}

              {showNewParentForm && (
                <div className="mt-2 p-4 rounded-xl border-2 border-[#FFD5C5] bg-[#FFF0EB]/40 space-y-3">
                  <p className="text-xs font-bold text-[#FF5E3A] flex items-center gap-1.5">
                    <UserPlus className="w-3.5 h-3.5" />
                    Register New Parent Account
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1">
                        Full Name *
                      </label>
                      <input
                        type="text"
                        required={showNewParentForm}
                        value={newParentData.name}
                        onChange={(e) => setNewParentData({ ...newParentData, name: e.target.value })}
                        placeholder="Parent Full Name"
                        className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-800 focus:outline-none focus:border-[#FF5E3A] transition"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1">
                        Email Address *
                      </label>
                      <input
                        type="email"
                        required={showNewParentForm}
                        value={newParentData.email}
                        onChange={(e) => setNewParentData({ ...newParentData, email: e.target.value })}
                        placeholder="parent@example.com"
                        className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-800 focus:outline-none focus:border-[#FF5E3A] transition"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1">
                        Phone Number
                      </label>
                      <input
                        type="tel"
                        value={newParentData.phone}
                        onChange={(e) => setNewParentData({ ...newParentData, phone: e.target.value })}
                        placeholder="+91 98765 43210"
                        className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-800 focus:outline-none focus:border-[#FF5E3A] transition"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1">
                        Default Password
                      </label>
                      <input
                        type="text"
                        value={newParentData.password}
                        onChange={(e) => setNewParentData({ ...newParentData, password: e.target.value })}
                        placeholder="Parent@123"
                        className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-800 focus:outline-none focus:border-[#FF5E3A] transition"
                      />
                    </div>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={creatingParent}
                      onClick={handleCreateParent}
                      className="flex items-center gap-1.5 px-4 py-2 bg-[#FF5E3A] hover:bg-[#E04826] text-white font-bold text-xs rounded-xl shadow-sm transition disabled:opacity-60 cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {creatingParent ? 'Creating...' : 'Create & Link Parent'}
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Transport Route
              </label>
              <select
                value={formData.routeId}
                onChange={(e) => setFormData({ ...formData, routeId: e.target.value })}
                className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#FF5E3A]/20 focus:border-[#FF5E3A] transition"
              >
                <option value="">No Transport Required</option>
                {routesList.map((r) => (
                  <option key={r._id} value={r._id}>
                    {r.routeName} ({r.vehicleNumber})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Profile Image URL
              </label>
              <input
                type="url"
                value={formData.profileImage}
                onChange={(e) => setFormData({ ...formData, profileImage: e.target.value })}
                placeholder="https://... (optional)"
                className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#FF5E3A]/20 focus:border-[#FF5E3A] transition"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
              Residential Address
            </label>
            <textarea
              rows="2"
              value={formData.address}
              onChange={(e) => setFormData({ ...formData, address: e.target.value })}
              placeholder="Full home address..."
              className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#FF5E3A]/20 focus:border-[#FF5E3A] transition"
            />
          </div>

          <div className="flex justify-end gap-3 pt-4 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setIsFormModalOpen(false)}
              className="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-xl transition cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 bg-[#FF5E3A] hover:bg-[#E04826] text-white font-bold text-xs rounded-xl shadow-xs transition cursor-pointer disabled:opacity-60"
            >
              {submitting ? 'Saving...' : editingStudent ? 'Save Changes' : 'Complete Admission'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Comprehensive Student Profile Modal */}
      {selectedStudent && (
        <Modal
          isOpen={isViewModalOpen}
          onClose={() => setIsViewModalOpen(false)}
          title="Student Comprehensive Record"
        >
          <div className="space-y-5">
            <div className="flex items-center justify-between gap-4 pb-5 border-b border-slate-200 flex-wrap">
              <div className="flex items-center gap-4">
                <StudentAvatar student={selectedStudent} size="lg" />
                <div>
                  <h3 className="text-xl font-extrabold text-slate-900">{selectedStudent.name}</h3>
                  <p className="text-xs text-slate-500 font-semibold font-mono mt-0.5">
                    {selectedStudent.studentId} &bull; Roll #{selectedStudent.rollNumber}
                  </p>
                  <div className="flex items-center gap-2 mt-2 flex-wrap">
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-[#FFF0EB] text-[#FF5E3A] border border-[#FFD5C5]">
                      {selectedStudent.classGrade} - {selectedStudent.section}
                    </span>
                    <StatusBadge status={selectedStudent.status} />
                  </div>
                </div>
              </div>

              {canEditStudent && (
                <button
                  type="button"
                  onClick={() => {
                    setIsViewModalOpen(false);
                    handleOpenEdit(selectedStudent);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#0F172A] hover:bg-[#FF5E3A] text-white font-bold text-xs rounded-xl transition cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>Edit Student</span>
                </button>
              )}
            </div>

            {/* Live Attendance & Fee Snapshot */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-3.5 rounded-xl bg-[#FFF0EB]/60 border border-[#FFD5C5] flex items-center justify-between">
                <div>
                  <span className="text-[11px] font-bold uppercase text-[#FF5E3A] flex items-center gap-1">
                    <CalendarCheck className="w-3.5 h-3.5" />
                    Attendance Record
                  </span>
                  <div className="text-lg font-black text-slate-900 mt-1">
                    {studentSnapshot.loading ? '...' : `${studentSnapshot.attendance?.percentage ?? 0}%`}
                  </div>
                  <div className="text-[11px] text-slate-600">
                    {studentSnapshot.attendance
                      ? `${studentSnapshot.attendance.presentDays ?? studentSnapshot.attendance.present ?? 0} Present • ${
                          studentSnapshot.attendance.absentDays ?? studentSnapshot.attendance.absent ?? 0
                        } Absent`
                      : 'No records marked'}
                  </div>
                </div>
                <Link
                  to="/attendance"
                  className="text-[11px] font-bold text-[#FF5E3A] hover:underline whitespace-nowrap"
                >
                  Sheet &rarr;
                </Link>
              </div>

              {canViewFees && (
                <div className="p-3.5 rounded-xl bg-slate-900 text-white border border-slate-800 flex items-center justify-between">
                  <div>
                    <span className="text-[11px] font-bold uppercase text-orange-300 flex items-center gap-1">
                      <CreditCard className="w-3.5 h-3.5" />
                      Fee Balance
                    </span>
                    <div className="text-lg font-black mt-1">
                      {studentSnapshot.loading ? '...' : formatCurrency(studentSnapshot.pendingFees)}
                    </div>
                    <div className="text-[11px] text-slate-300">
                      Total Billed: {formatCurrency(studentSnapshot.totalFees)}
                    </div>
                  </div>
                  <Link
                    to="/fees"
                    className="text-[11px] font-bold text-orange-300 hover:underline whitespace-nowrap"
                  >
                    Ledger &rarr;
                  </Link>
                </div>
              )}
            </div>

            {/* Core Identity Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <span className="text-slate-500 block mb-0.5">Date of Birth</span>
                <span className="font-bold text-slate-900">{formatDate(selectedStudent.dateOfBirth)}</span>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <span className="text-slate-500 block mb-0.5">Admission Number</span>
                <span className="font-bold font-mono text-slate-900">{selectedStudent.admissionNumber || 'N/A'}</span>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <span className="text-slate-500 block mb-0.5">Gender &amp; Admission Date</span>
                <span className="font-bold text-slate-900">
                  {selectedStudent.gender || 'N/A'} &bull; {formatDate(selectedStudent.admissionDate)}
                </span>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <span className="text-slate-500 block mb-0.5">Student Contact</span>
                <span className="font-bold text-slate-900 flex items-center gap-1 truncate">
                  <Mail className="w-3 h-3 text-[#FF5E3A] shrink-0" />
                  <span className="truncate">{selectedStudent.email || 'No email'}</span>
                </span>
                <span className="text-slate-600 block mt-0.5">{selectedStudent.phone || 'No phone'}</span>
              </div>
            </div>

            {/* Address & Transport */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                <span className="text-slate-500 font-bold block mb-1 flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-[#FF5E3A]" />
                  Residential Address
                </span>
                <span className="font-medium text-slate-800">{selectedStudent.address?.trim() || 'Not specified'}</span>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                <span className="text-slate-500 font-bold block mb-1 flex items-center gap-1.5">
                  <Bus className="w-3.5 h-3.5 text-[#FF5E3A]" />
                  Transport Route
                </span>
                {selectedStudent.routeId?.routeName ? (
                  <div className="space-y-0.5 text-slate-800">
                    <p className="font-bold">{selectedStudent.routeId.routeName}</p>
                    <p className="text-[11px] text-slate-500">
                      {selectedStudent.routeId.vehicleNumber} &bull; {selectedStudent.routeId.driverName} ({selectedStudent.routeId.driverPhone})
                    </p>
                  </div>
                ) : (
                  <span className="text-slate-500">No transport assigned</span>
                )}
              </div>
            </div>

            {/* Guardian Information */}
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs">
              <h4 className="font-bold text-slate-900 mb-2 flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-[#FF5E3A]" />
                Guardian Information
              </h4>
              {selectedStudent.parentIds?.length > 0 ? (
                <div className="space-y-2">
                  {selectedStudent.parentIds.map((p, i) => (
                    <div key={p._id || i} className="flex flex-wrap items-center justify-between gap-2 text-slate-600 border-b last:border-b-0 border-slate-200/70 pb-1.5 last:pb-0">
                      <span className="font-bold text-slate-800">{p.name}</span>
                      <div className="flex items-center gap-3 text-[11px]">
                        <span>{p.email}</span>
                        {p.phone && (
                          <span className="inline-flex items-center gap-1 font-medium text-slate-700">
                            <Phone className="w-3 h-3 text-[#FF5E3A]" />
                            {p.phone}
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-slate-500">No parent/guardian account linked yet.</p>
              )}
            </div>

            <div className="flex justify-end gap-3 pt-4 border-t border-slate-100">
              <button
                type="button"
                onClick={() => window.print()}
                className="flex items-center gap-1.5 px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs rounded-xl border border-slate-200 transition cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print Profile</span>
              </button>
              <button
                type="button"
                onClick={() => setIsViewModalOpen(false)}
                className="px-4 py-2 bg-[#0F172A] hover:bg-slate-800 text-white font-semibold text-xs rounded-xl transition cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Delete Confirmation */}
      <ConfirmDialog
        isOpen={deleteConfirm.isOpen}
        onClose={() => setDeleteConfirm({ isOpen: false, id: null, name: '' })}
        onConfirm={handleDelete}
        title="Remove Student Record"
        message={`Are you sure you want to delete ${deleteConfirm.name || 'this student'}? Associated records will be affected.`}
      />
    </div>
  );
};

export default Students;
