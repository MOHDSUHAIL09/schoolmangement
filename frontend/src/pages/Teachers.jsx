import React, { useState, useEffect } from 'react';
import { teacherAPI, studentAPI } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useSchool } from '../context/SchoolContext.jsx';
import { DataTable } from '../components/DataTable.jsx';
import { StatusBadge } from '../components/StatusBadge.jsx';
import { Modal } from '../components/Modal.jsx';
import { ConfirmDialog } from '../components/ConfirmDialog.jsx';
import { Loader } from '../components/Loader.jsx';
import { formatCurrency, formatDate } from '../utils/formatters.js';
import {
  UserCheck,
  Phone,
  Mail,
  Plus,
  Eye,
  EyeOff,
  Pencil,
  Trash2,
  Printer,
  ShieldCheck,
  Lock,
  Image as ImageIcon,
  Users,
  Building2,
  BadgeDollarSign,
  RotateCcw,
  BookOpen,
  Calendar,
  MapPin
} from 'lucide-react';

const DEPARTMENTS = [
  'General Academics',
  'Science',
  'Mathematics',
  'English',
  'Social Studies',
  'Computer Science',
  'Arts & Physical Education'
];

const DEFAULT_FORM = {
  name: '',
  email: '',
  phone: '',
  department: 'General Academics',
  designation: 'Senior Faculty',
  qualification: 'M.Ed., Pedagogical Specialist',
  salary: 4800,
  experienceYears: 3,
  joiningDate: new Date().toISOString().slice(0, 10),
  status: 'Active',
  assignedClasses: [],
  password: 'Teacher@123',
  profileImage: '',
  address: ''
};

const TeacherAvatar = ({ teacher, size = 'md' }) => {
  const [imgError, setImgError] = useState(false);
  const name = teacher?.name || 'Faculty';
  const cleaned = name.replace(/^(Dr\.|Prof\.|Professor|Mr\.|Mrs\.|Ms\.)\s+/i, '').trim();
  const initials = cleaned
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const sizeClass = size === 'lg' ? 'w-20 h-20 rounded-2xl text-xl' : 'w-10 h-10 rounded-full text-xs';

  if (teacher?.profileImage && !imgError) {
    return (
      <img
        src={teacher.profileImage}
        alt={name}
        onError={() => setImgError(true)}
        className={`${sizeClass} object-cover border border-slate-200 shrink-0 shadow-xs`}
      />
    );
  }

  return (
    <div
      className={`${sizeClass} bg-gradient-to-br from-[#FF5E3A] to-[#E04826] text-white font-black flex items-center justify-center border border-[#FF8C70]/50 shrink-0 shadow-xs`}
    >
      {initials || 'TC'}
    </div>
  );
};

export const Teachers = () => {
  const { role } = useAuth();
  const { showToast } = useSchool();

  const canManageFaculty = ['super_admin', 'admin', 'principal'].includes(role);

  const [teachers, setTeachers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [classesList, setClassesList] = useState([
    'Class 1', 'Class 2', 'Class 3', 'Class 4', 'Class 5', 'Class 6',
    'Class 7', 'Class 8', 'Class 9', 'Class 10', 'Class 11', 'Class 12'
  ]);

  // Filters
  const [selectedDept, setSelectedDept] = useState('');
  const [selectedStatus, setSelectedStatus] = useState('');

  // Modals
  const [isFormModalOpen, setIsFormModalOpen] = useState(false);
  const [editingTeacher, setEditingTeacher] = useState(null);
  const [formData, setFormData] = useState(DEFAULT_FORM);
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [isViewModalOpen, setIsViewModalOpen] = useState(false);
  const [selectedTeacher, setSelectedTeacher] = useState(null);
  const [deleteConfirm, setDeleteConfirm] = useState({ isOpen: false, id: null, name: '' });

  useEffect(() => {
    fetchTeachers();
    fetchClassesMeta();
  }, []);

  const fetchClassesMeta = async () => {
    try {
      const res = await studentAPI.getClassesMeta();
      if (res.success && Array.isArray(res.data?.classes) && res.data.classes.length > 0) {
        setClassesList(res.data.classes);
      }
    } catch {
      // keep default classes list
    }
  };

  const fetchTeachers = async () => {
    setLoading(true);
    try {
      const res = await teacherAPI.getAll({ limit: 200 });
      if (res.success && res.data?.teachers) {
        setTeachers(res.data.teachers);
      }
    } catch (err) {
      showToast(err.message || 'Error loading faculty records', 'error', 'Error Loading Teachers');
    } finally {
      setLoading(false);
    }
  };

  const resetFilters = () => {
    setSelectedDept('');
    setSelectedStatus('');
  };

  const handleOpenAdd = () => {
    setEditingTeacher(null);
    setFormData({ ...DEFAULT_FORM, joiningDate: new Date().toISOString().slice(0, 10) });
    setShowPassword(false);
    setIsFormModalOpen(true);
  };

  const handleOpenEdit = (teacher) => {
    setEditingTeacher(teacher);
    const jDate = teacher.joiningDate ? new Date(teacher.joiningDate).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10);
    setFormData({
      name: teacher.name || '',
      email: teacher.email || '',
      phone: teacher.phone || '',
      department: teacher.department || 'General Academics',
      designation: teacher.designation || 'Senior Faculty',
      qualification: teacher.qualification || 'M.Ed., Pedagogical Specialist',
      salary: teacher.salary ?? 0,
      experienceYears: teacher.experienceYears ?? 0,
      joiningDate: jDate,
      status: teacher.status || 'Active',
      assignedClasses: Array.isArray(teacher.assignedClasses) ? teacher.assignedClasses : [],
      password: '',
      profileImage: teacher.profileImage || '',
      address: teacher.address || ''
    });
    setIsFormModalOpen(true);
  };

  const toggleClassAssignment = (cls) => {
    setFormData((prev) => {
      const exists = prev.assignedClasses.includes(cls);
      return {
        ...prev,
        assignedClasses: exists
          ? prev.assignedClasses.filter((c) => c !== cls)
          : [...prev.assignedClasses, cls]
      };
    });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!formData.name.trim() || (!editingTeacher && !formData.email.trim())) {
      showToast('Name and email are required.', 'error', 'Validation');
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        name: formData.name.trim(),
        phone: formData.phone.trim(),
        department: formData.department || 'General Academics',
        designation: formData.designation.trim() || 'Senior Faculty',
        qualification: formData.qualification.trim() || 'M.Ed., Pedagogical Specialist',
        salary: formData.salary !== '' ? Math.max(0, Number(formData.salary)) : 0,
        experienceYears: formData.experienceYears !== '' ? Math.max(0, Number(formData.experienceYears)) : 0,
        joiningDate: formData.joiningDate || undefined,
        status: formData.status || 'Active',
        assignedClasses: formData.assignedClasses || [],
        profileImage: formData.profileImage.trim(),
        address: formData.address.trim()
      };

      const res = editingTeacher
        ? await teacherAPI.update(editingTeacher._id, payload)
        : await teacherAPI.create({
            ...payload,
            email: formData.email.trim(),
            password: formData.password || 'Teacher@123'
          });

      if (res.success) {
        showToast(
          editingTeacher ? `Faculty "${formData.name}" updated successfully!` : `Teacher "${formData.name}" added to database!`,
          'success',
          editingTeacher ? 'Profile Updated' : 'Faculty Onboarded'
        );
        setIsFormModalOpen(false);
        fetchTeachers();
      }
    } catch (err) {
      showToast(err.message || 'Failed to save teacher record.', 'error', 'Submission Failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteConfirm.id) return;
    try {
      const res = await teacherAPI.delete(deleteConfirm.id);
      if (res.success) {
        showToast('Faculty member removed from database', 'success');
        setDeleteConfirm({ isOpen: false, id: null, name: '' });
        fetchTeachers();
      }
    } catch (err) {
      showToast(err.message || 'Delete failed', 'error', 'Delete Failed');
    }
  };

  const uniqueDepartments = Array.from(
    new Set([...DEPARTMENTS, ...teachers.map((t) => t.department).filter(Boolean)])
  );

  const filteredTeachers = teachers.filter((t) => {
    if (selectedDept && t.department !== selectedDept) return false;
    if (selectedStatus && (t.status || 'Active') !== selectedStatus) return false;
    return true;
  });

  const activeTeachersCount = teachers.filter((t) => (t.status || 'Active') === 'Active').length;
  const activeDeptCount = new Set(teachers.map((t) => t.department).filter(Boolean)).size;
  const totalMonthlyPayroll = teachers.reduce((sum, t) => sum + (Number(t.salary) || 0), 0);
  const hasFilters = Boolean(selectedDept || selectedStatus);

  const columns = [
    {
      header: 'Faculty Member',
      accessor: 'name',
      sortable: true,
      render: (row) => (
        <div className="flex items-center gap-2.5">
          <TeacherAvatar teacher={row} />
          <div className="min-w-0">
            <div className="font-bold text-slate-900 truncate max-w-[150px]">{row.name}</div>
            <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
              {row.teacherId && (
                <span className="px-1.5 py-0.5 rounded bg-[#FFF0EB] border border-[#FFD5C5] text-[10px] font-mono font-bold text-[#FF5E3A]">
                  {row.teacherId}
                </span>
              )}
              <span className="text-[11px] text-slate-500 font-medium truncate max-w-[100px]">
                {row.designation || 'Senior Faculty'}
              </span>
            </div>
          </div>
        </div>
      )
    },
    {
      header: 'Department & Classes',
      accessor: 'department',
      sortable: true,
      render: (row) => (
        <div>
          <span className="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-800 font-semibold text-xs border border-slate-200 inline-block">
            {row.department || 'General Academics'}
          </span>
          <div className="text-[11px] text-slate-500 mt-1 truncate max-w-[140px]">
            {row.assignedClasses?.length > 0 ? row.assignedClasses.join(', ') : 'All / Unassigned'}
          </div>
        </div>
      )
    },
    {
      header: 'Contact',
      accessor: 'email',
      render: (row) => (
        <div className="text-xs space-y-0.5 max-w-[170px]">
          <div className="flex items-center gap-1.5 text-slate-800 font-medium truncate">
            <Mail className="w-3.5 h-3.5 text-[#FF5E3A] shrink-0" />
            <span className="truncate">{row.email}</span>
          </div>
          <div className="flex items-center gap-1.5 text-slate-500">
            <Phone className="w-3 h-3 text-slate-400 shrink-0" />
            <span>{row.phone?.trim() || 'Not provided'}</span>
          </div>
        </div>
      )
    },
    {
      header: 'Salary',
      accessor: 'salary',
      sortable: true,
      render: (row) => (
        <span className="font-mono font-bold text-xs text-slate-900">
          {formatCurrency(row.salary ?? 0)}
        </span>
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
            onClick={() => {
              setSelectedTeacher(row);
              setIsViewModalOpen(true);
            }}
            className="p-1.5 rounded-lg bg-slate-100 hover:bg-[#FFF0EB] text-slate-600 hover:text-[#FF5E3A] transition cursor-pointer"
            title="View Profile"
          >
            <Eye className="w-4 h-4" />
          </button>
          {canManageFaculty && (
            <button
              type="button"
              onClick={() => handleOpenEdit(row)}
              className="p-1.5 rounded-lg bg-slate-100 hover:bg-[#FFF0EB] text-slate-600 hover:text-[#FF5E3A] transition cursor-pointer"
              title="Edit Teacher"
            >
              <Pencil className="w-4 h-4" />
            </button>
          )}
          {canManageFaculty && (
            <button
              type="button"
              onClick={() => setDeleteConfirm({ isOpen: true, id: row._id, name: row.name })}
              className="p-1.5 rounded-lg bg-slate-100 hover:bg-red-50 text-slate-500 hover:text-red-600 transition cursor-pointer"
              title="Delete Teacher"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
        </div>
      )
    }
  ];

  const formatExportRows = (rows) =>
    rows.map((t) => ({
      'Teacher ID': t.teacherId || '',
      Name: t.name || '',
      Designation: t.designation || '',
      Department: t.department || '',
      Qualification: t.qualification || '',
      'Assigned Classes': t.assignedClasses?.length ? t.assignedClasses.join(', ') : 'Unassigned',
      Email: t.email || '',
      Phone: t.phone || 'Not provided',
      'Monthly Salary ($)': t.salary ?? 0,
      'Experience (Years)': t.experienceYears ?? 0,
      Status: t.status || 'Active'
    }));

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight flex items-center gap-2.5">
            <UserCheck className="w-7 h-7 text-[#FF5E3A] shrink-0" />
            <span>Teaching Faculty &amp; Instructors</span>
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            Manage faculty profiles, department rosters, class allocations, and payroll baselines.
          </p>
        </div>

        {canManageFaculty && (
          <button
            type="button"
            onClick={handleOpenAdd}
            className="flex items-center gap-2 px-4 py-2.5 bg-[#FF5E3A] hover:bg-[#E04826] text-white font-bold text-xs sm:text-sm rounded-xl shadow-md shadow-[#FF5E3A]/25 transition duration-150 self-start sm:self-auto whitespace-nowrap cursor-pointer shrink-0"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>Add New Teacher</span>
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
            <span>Total Faculty</span>
            <Users className="w-4 h-4 text-[#FF5E3A]" />
          </div>
          <div className="text-2xl font-black mt-2">{teachers.length}</div>
          <div className="text-[11px] text-slate-400 mt-0.5">Click to show all</div>
        </button>

        <button
          type="button"
          onClick={() => setSelectedStatus(selectedStatus === 'Active' ? '' : 'Active')}
          className="text-left bg-white p-4 rounded-2xl border border-[#FFD5C5] shadow-xs hover:border-[#FF5E3A] transition cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-500">
            <span>Active Faculty</span>
            <UserCheck className="w-4 h-4 text-[#FF5E3A]" />
          </div>
          <div className="text-2xl font-black text-slate-900 mt-2">{activeTeachersCount}</div>
          <div className="text-[11px] text-[#FF5E3A] font-semibold mt-0.5">
            {teachers.length > 0 ? Math.round((activeTeachersCount / teachers.length) * 100) : 0}% Active status
          </div>
        </button>

        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
          <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-500">
            <span>Departments</span>
            <Building2 className="w-4 h-4 text-[#FF5E3A]" />
          </div>
          <div className="text-2xl font-black text-slate-900 mt-2">{activeDeptCount}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">Academic divisions</div>
        </div>

        <div className="bg-gradient-to-br from-[#FF5E3A] to-[#E04826] text-white p-4 rounded-2xl border border-[#FF8C70]/40 shadow-sm">
          <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-orange-100">
            <span>Monthly Payroll</span>
            <BadgeDollarSign className="w-4 h-4 text-white" />
          </div>
          <div className="text-2xl font-black mt-2">{formatCurrency(totalMonthlyPayroll)}</div>
          <div className="text-[11px] text-orange-100 mt-0.5">Combined base salaries</div>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="flex flex-wrap items-center gap-3">
        <select
          value={selectedDept}
          onChange={(e) => setSelectedDept(e.target.value)}
          className="bg-white border border-slate-200 rounded-xl px-3.5 py-2 text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#FF5E3A]/20 focus:border-[#FF5E3A] shadow-xs cursor-pointer"
        >
          <option value="">All Departments</option>
          {uniqueDepartments.map((dept) => (
            <option key={dept} value={dept}>
              {dept}
            </option>
          ))}
        </select>

        <select
          value={selectedStatus}
          onChange={(e) => setSelectedStatus(e.target.value)}
          className="bg-white border border-slate-200 rounded-xl px-3.5 py-2 text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#FF5E3A]/20 focus:border-[#FF5E3A] shadow-xs cursor-pointer"
        >
          <option value="">All Statuses</option>
          {['Active', 'On Leave', 'Inactive'].map((st) => (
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

      {/* Faculty Data Table */}
      {loading ? (
        <div className="p-12 bg-white rounded-2xl border border-slate-200 shadow-xs">
          <Loader message="Loading teaching faculty..." />
        </div>
      ) : (
        <DataTable
          columns={columns}
          data={filteredTeachers}
          searchPlaceholder="Search teacher by name, ID, email, or department..."
          exportFileName="Faculty_Roster"
          exportFormatter={formatExportRows}
        />
      )}

      {/* Unified Add / Edit Teacher Modal */}
      <Modal
        isOpen={isFormModalOpen}
        onClose={() => setIsFormModalOpen(false)}
        title={editingTeacher ? `Edit Teacher: ${editingTeacher.name}` : 'Onboard New Teacher'}
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">Full Name *</label>
              <input
                type="text"
                required
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                placeholder="e.g. Dr. Robert Chen"
                className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#FF5E3A]/20 focus:border-[#FF5E3A] transition"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Official Email Address *
              </label>
              <input
                type="email"
                required={!editingTeacher}
                disabled={Boolean(editingTeacher)}
                value={formData.email}
                onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                placeholder="teacher.chen@school.com"
                className="w-full bg-white disabled:bg-slate-100 disabled:text-slate-500 border border-slate-200 rounded-xl px-3.5 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#FF5E3A]/20 focus:border-[#FF5E3A] transition"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Contact Phone
              </label>
              <input
                type="tel"
                value={formData.phone}
                onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                placeholder="+1 (555) 200-0010"
                pattern="^[0-9+\-\s()]{7,20}$"
                title="Enter a valid phone number (7 to 20 digits, +, -, spaces, parentheses)."
                className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#FF5E3A]/20 focus:border-[#FF5E3A] transition"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">Department</label>
              <select
                value={formData.department}
                onChange={(e) => setFormData({ ...formData, department: e.target.value })}
                className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#FF5E3A]/20 focus:border-[#FF5E3A] transition"
              >
                {uniqueDepartments.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">Designation</label>
              <input
                type="text"
                value={formData.designation}
                onChange={(e) => setFormData({ ...formData, designation: e.target.value })}
                placeholder="Senior Faculty / Department Head"
                className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#FF5E3A]/20 focus:border-[#FF5E3A] transition"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Qualification
              </label>
              <input
                type="text"
                value={formData.qualification}
                onChange={(e) => setFormData({ ...formData, qualification: e.target.value })}
                placeholder="e.g. M.Sc. Physics, B.Ed."
                className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#FF5E3A]/20 focus:border-[#FF5E3A] transition"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Monthly Salary ($)
              </label>
              <input
                type="number"
                min="0"
                step="50"
                value={formData.salary}
                onChange={(e) => setFormData({ ...formData, salary: e.target.value })}
                placeholder="4800"
                className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#FF5E3A]/20 focus:border-[#FF5E3A] transition font-mono"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Experience (Years)
              </label>
              <input
                type="number"
                min="0"
                max="60"
                value={formData.experienceYears}
                onChange={(e) => setFormData({ ...formData, experienceYears: e.target.value })}
                placeholder="3"
                className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#FF5E3A]/20 focus:border-[#FF5E3A] transition font-mono"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Joining Date
              </label>
              <input
                type="date"
                value={formData.joiningDate}
                onChange={(e) => setFormData({ ...formData, joiningDate: e.target.value })}
                className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#FF5E3A]/20 focus:border-[#FF5E3A] transition"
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
                <option value="On Leave">On Leave</option>
                <option value="Inactive">Inactive</option>
              </select>
            </div>

            {!editingTeacher && (
              <div className="sm:col-span-2">
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                  Default Login Password *
                </label>
                <div className="relative">
                  <Lock className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={formData.password}
                    onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                    placeholder="Teacher@123"
                    className="w-full bg-white border border-slate-200 rounded-xl pl-9 pr-10 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#FF5E3A]/20 focus:border-[#FF5E3A] transition font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                    title={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Assigned Classes Multi-Select Pills */}
          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
              Assigned Classes ({formData.assignedClasses.length} selected)
            </label>
            <div className="flex flex-wrap gap-1.5 p-3 rounded-xl bg-slate-50 border border-slate-200">
              {classesList.map((cls) => {
                const selected = formData.assignedClasses.includes(cls);
                return (
                  <button
                    key={cls}
                    type="button"
                    onClick={() => toggleClassAssignment(cls)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-bold transition cursor-pointer border ${
                      selected
                        ? 'bg-[#FF5E3A] text-white border-[#FF5E3A] shadow-2xs'
                        : 'bg-white text-slate-600 border-slate-200 hover:border-[#FF5E3A]'
                    }`}
                  >
                    {cls}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
              Profile Image URL (Optional)
            </label>
            <div className="relative">
              <ImageIcon className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="url"
                value={formData.profileImage}
                onChange={(e) => setFormData({ ...formData, profileImage: e.target.value })}
                placeholder="https://images.unsplash.com/photo-..."
                className="w-full bg-white border border-slate-200 rounded-xl pl-9 pr-3.5 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#FF5E3A]/20 focus:border-[#FF5E3A] transition"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">Address</label>
            <input
              type="text"
              value={formData.address}
              onChange={(e) => setFormData({ ...formData, address: e.target.value })}
              placeholder="Faculty residential address..."
              className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#FF5E3A]/20 focus:border-[#FF5E3A] transition"
            />
          </div>

          {!editingTeacher && (
            <div className="p-3 rounded-xl bg-[#FFF0EB]/60 border border-[#FFD5C5] text-xs text-slate-700 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#FF5E3A] shrink-0" />
              <span>Creates a Teacher record and links their faculty login account automatically.</span>
            </div>
          )}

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
              className="px-5 py-2 bg-[#FF5E3A] hover:bg-[#E04826] text-white font-bold text-xs rounded-xl shadow-xs transition cursor-pointer disabled:opacity-50"
            >
              {submitting ? 'Saving...' : editingTeacher ? 'Save Changes' : 'Add Teacher'}
            </button>
          </div>
        </form>
      </Modal>

      {/* View Teacher Profile Modal */}
      {selectedTeacher && (
        <Modal
          isOpen={isViewModalOpen}
          onClose={() => setIsViewModalOpen(false)}
          title="Faculty Comprehensive Profile"
        >
          <div className="space-y-5">
            <div className="flex items-center justify-between gap-4 pb-5 border-b border-slate-200 flex-wrap">
              <div className="flex items-center gap-4">
                <TeacherAvatar teacher={selectedTeacher} size="lg" />
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-xl font-extrabold text-slate-900">{selectedTeacher.name}</h3>
                    {selectedTeacher.teacherId && (
                      <span className="px-2 py-0.5 rounded-full bg-[#FFF0EB] text-[#FF5E3A] text-xs font-mono font-bold border border-[#FFD5C5]">
                        {selectedTeacher.teacherId}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 font-semibold mt-0.5">
                    {selectedTeacher.designation || 'Senior Faculty'} &bull; {selectedTeacher.department || 'General Academics'}
                  </p>
                  <div className="flex items-center gap-2 mt-2 flex-wrap">
                    <StatusBadge status={selectedTeacher.status || 'Active'} />
                    <span className="text-xs text-slate-500">
                      &bull; {selectedTeacher.qualification || 'M.Ed., Pedagogical Specialist'}
                    </span>
                  </div>
                </div>
              </div>

              {canManageFaculty && (
                <button
                  type="button"
                  onClick={() => {
                    setIsViewModalOpen(false);
                    handleOpenEdit(selectedTeacher);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#0F172A] hover:bg-[#FF5E3A] text-white font-bold text-xs rounded-xl transition cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>Edit Teacher</span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                <span className="text-slate-500 block mb-1">Official Email</span>
                <span className="font-bold text-slate-900 break-all">{selectedTeacher.email}</span>
              </div>
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                <span className="text-slate-500 block mb-1">Contact Phone</span>
                <span className="font-bold text-slate-900">{selectedTeacher.phone?.trim() || 'Not provided'}</span>
              </div>
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                <span className="text-slate-500 block mb-1">Department &amp; Experience</span>
                <span className="font-bold text-slate-900">
                  {selectedTeacher.department || 'General Academics'} &bull; {selectedTeacher.experienceYears ?? 0} yrs
                </span>
              </div>
              <div className="p-3.5 rounded-xl bg-[#FFF0EB]/60 border border-[#FFD5C5]">
                <span className="text-[#FF5E3A] font-bold block mb-1">Base Monthly Salary</span>
                <span className="font-black font-mono text-slate-900 text-sm">
                  {formatCurrency(selectedTeacher.salary ?? 0)}
                </span>
              </div>
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                <span className="text-slate-500 flex items-center gap-1 mb-1">
                  <Calendar className="w-3.5 h-3.5 text-[#FF5E3A]" />
                  Joining Date
                </span>
                <span className="font-bold text-slate-900">{formatDate(selectedTeacher.joiningDate)}</span>
              </div>
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                <span className="text-slate-500 flex items-center gap-1 mb-1">
                  <MapPin className="w-3.5 h-3.5 text-[#FF5E3A]" />
                  Address
                </span>
                <span className="font-medium text-slate-800">{selectedTeacher.address?.trim() || 'Not provided'}</span>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs">
              <span className="text-slate-700 font-bold flex items-center gap-1.5 mb-2">
                <BookOpen className="w-3.5 h-3.5 text-[#FF5E3A]" />
                Assigned Classes
              </span>
              {selectedTeacher.assignedClasses?.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {selectedTeacher.assignedClasses.map((cls) => (
                    <span
                      key={cls}
                      className="px-2.5 py-0.5 rounded-full bg-[#FFF0EB] text-[#FF5E3A] border border-[#FFD5C5] font-bold text-[11px]"
                    >
                      {cls}
                    </span>
                  ))}
                </div>
              ) : (
                <span className="text-slate-500">No specific classes assigned yet.</span>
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
        title="Remove Faculty Member"
        message={`Are you certain you wish to delete teacher "${deleteConfirm.name}"? This action cannot be undone.`}
      />
    </div>
  );
};

export default Teachers;
