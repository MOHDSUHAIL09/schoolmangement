import React, { useState, useEffect } from 'react';
import { useAuth } from '../context/AuthContext.jsx';
import { getSocket } from '../services/socket.js';
import { useSchool } from '../context/SchoolContext.jsx';
import {
  studentAPI,
  teacherAPI,
  teacherAttendanceAPI,
  attendanceAPI,
  feeAPI,
  homeworkAPI,
  examAPI,
  noticeAPI,
  parentNotificationAPI
} from '../services/api.js';
import { Loader } from '../components/Loader.jsx';
import { formatCurrency, formatDate } from '../utils/formatters.js';
import { Link, useNavigate } from 'react-router-dom';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip
} from 'recharts';
import {
  GraduationCap,
  Users,
  CalendarCheck,
  CreditCard,
  BookOpen,
  FileSpreadsheet,
  Bus,
  ArrowRight,
  Clock,
  AlertCircle,
  MessageSquare,
  Send,
  Bell,
  Layers,
  ChevronRight,
  Activity,
  Check,
  ArrowUpRight,
  Download
} from 'lucide-react';

const TIMETABLE_SLOTS = [
  { startMin: 495, endMin: 540, label: '08:15 AM – 09:00 AM', title: 'Morning Assembly & Period 1', room: 'Main Quad & Homerooms' },
  { startMin: 540, endMin: 675, label: '09:00 AM – 11:15 AM', title: 'Core Subject Lectures (Periods 2–4)', room: 'Academic Wing A & B' },
  { startMin: 690, endMin: 735, label: '11:30 AM – 12:15 PM', title: 'Mathematics & Analytical Logic', room: 'Rooms 101 to 104 • Secondary Division' },
  { startMin: 735, endMin: 780, label: '12:15 PM – 01:00 PM', title: 'Campus Lunch & Recess', room: 'Dining Commons' },
  { startMin: 780, endMin: 870, label: '01:00 PM – 02:30 PM', title: 'Science Lab & Practical Workshops', room: 'STEM Laboratories' },
  { startMin: 870, endMin: 930, label: '02:30 PM – 03:30 PM', title: 'Campus Dispersal & Bus Fleet', room: 'Transport Bays 1–4' }
];

const getCurrentScheduleState = () => {
  const now = new Date();
  const mins = now.getHours() * 60 + now.getMinutes();
  const activeSlot = TIMETABLE_SLOTS.find((s) => mins >= s.startMin && mins < s.endMin);
  if (activeSlot) {
    return { activeSlot, statusLabel: 'Active', remainingSlots: TIMETABLE_SLOTS.filter((s) => s.startMin > mins).slice(0, 3) };
  }
  const upcomingSlot = TIMETABLE_SLOTS.find((s) => s.startMin > mins);
  if (upcomingSlot) {
    return { activeSlot: upcomingSlot, statusLabel: 'Up Next', remainingSlots: TIMETABLE_SLOTS.filter((s) => s.startMin > upcomingSlot.startMin).slice(0, 3) };
  }
  return {
    activeSlot: { ...TIMETABLE_SLOTS[0], label: 'Next School Day • 08:15 AM – 09:00 AM' },
    statusLabel: 'After Hours',
    remainingSlots: TIMETABLE_SLOTS.slice(1, 4)
  };
};

export const Dashboard = () => {
  const { user, role, activeChild } = useAuth();
  const { settings } = useSchool();
  const navigate = useNavigate();

  const isAdminRole = ['super_admin', 'admin', 'principal'].includes(role);
  const isTeacher = role === 'teacher';
  const isStaff = isAdminRole || isTeacher;
  const isParent = role === 'parent';
  const isStudent = role === 'student';

  const [loading, setLoading] = useState(true);
  const [mounted, setMounted] = useState(false);
  const [chartPeriod, setChartPeriod] = useState('7d');
  const [activeSheet, setActiveSheet] = useState('sheet1');

  const [staffData, setStaffData] = useState({
    totalStudents: 0,
    activeStudents: 0,
    totalTeachers: 0,
    facultyOnDuty: 0,
    departmentCount: 0,
    attendanceRate: 0,
    attendanceDateLabel: 'Today Roll Call',
    todayAttendance: { present: 0, absent: 0, late: 0, totalMarked: 0 },
    feeStats: { totalCollected: 0, totalPending: 0, totalExpected: 0 },
    chartSeries: { '7d': [], '30d': [], '90d': [] },
    termAverage: 0,
    divisions: [],
    classSummary: [],
    recentAbsences: [],
    recentFees: [],
    homeworkTotal: 0,
    examTotal: 0,
    recentHomework: [],
    upcomingExams: [],
    notices: []
  });

  const [personalData, setPersonalData] = useState({
    studentName: '',
    classGrade: '',
    attendancePercentage: 0,
    presentDays: 0,
    absentDays: 0,
    lateDays: 0,
    todayStatus: 'Present',
    pendingFees: 0,
    paidFees: 0,
    totalFees: 0,
    feePaidPct: 100,
    homeworkCount: 0,
    examCount: 0,
    monthlyBreakdown: [],
    recentFees: [],
    recentHomework: [],
    upcomingExams: [],
    notices: []
  });
  const [parentAlerts, setParentAlerts] = useState([]);

  useEffect(() => {
    fetchDashboardData();
    const timer = setTimeout(() => setMounted(true), 100);
    return () => clearTimeout(timer);
  }, [role, activeChild?._id]);

  useEffect(() => {
    const socket = getSocket();
    if (!socket) return undefined;
    const onLiveAttendance = () => {
      fetchDashboardData();
    };
    const onParentNotification = (alertDoc) => {
      if (!alertDoc || !isParent) return;
      setParentAlerts((prev) => [alertDoc, ...prev.filter((a) => a._id !== alertDoc._id)].slice(0, 8));
    };
    socket.on('face_attendance_marked', onLiveAttendance);
    socket.on('attendance_updated', onLiveAttendance);
    socket.on('parent_notification', onParentNotification);
    return () => {
      socket.off('face_attendance_marked', onLiveAttendance);
      socket.off('attendance_updated', onLiveAttendance);
      socket.off('parent_notification', onParentNotification);
    };
  }, [role, activeChild?._id]);

  const fetchDashboardData = async () => {
    setLoading(true);
    try {
      if (isAdminRole) {
        const [studentsRes, attendRes, feeRes, recentFeesRes, hwRes, examRes, noticeRes, teachersRes, teacherAttRes] =
          await Promise.all([
            studentAPI.getAll({ limit: 1000 }),
            attendanceAPI.getOverview(),
            feeAPI.getStats(),
            feeAPI.getAll({ limit: 5 }),
            homeworkAPI.getAll({ limit: 4 }),
            examAPI.getAll({ limit: 4 }),
            noticeAPI.getAll({ limit: 4, publishedOnly: true }),
            teacherAPI.getAll({ limit: 200 }),
            role === 'super_admin' ? teacherAttendanceAPI.getDaily().catch(() => null) : Promise.resolve(null)
          ]);

        const fetchedStudents = studentsRes.data?.students || [];
        const totalStudents = studentsRes.data?.total ?? fetchedStudents.length;
        const activeStudents = fetchedStudents.filter((s) => s.status !== 'Inactive').length || totalStudents;

        const fetchedTeachers = teachersRes.data?.teachers || [];
        const totalTeachers = teachersRes.data?.total ?? fetchedTeachers.length;
        const activeTeachers = fetchedTeachers.filter((t) => t.isActive !== false && t.status !== 'Inactive').length || totalTeachers;
        const facultyOnDuty = teacherAttRes?.success && Array.isArray(teacherAttRes.data)
          ? teacherAttRes.data.filter((r) => r.status === 'Present' || r.status === 'Late').length
          : activeTeachers;
        const deptSet = new Set(fetchedTeachers.map((t) => t.department).filter(Boolean));

        const ov = attendRes.data || {};
        const hasToday = (ov.totalMarked ?? 0) > 0;
        const ref = hasToday ? ov : (ov.referenceSummary || ov);
        const attendanceDateLabel = hasToday
          ? "Today's Roll Call"
          : ov.referenceDate
          ? `Latest (${formatDate(ov.referenceDate)})`
          : 'Recent Roll Call';

        setStaffData({
          totalStudents,
          activeStudents,
          totalTeachers,
          facultyOnDuty,
          departmentCount: deptSet.size,
          attendanceRate: ov.overallPercentage ?? 0,
          attendanceDateLabel,
          todayAttendance: {
            present: ref.presentCount ?? 0,
            absent: ref.absentCount ?? 0,
            late: ref.lateCount ?? 0,
            totalMarked: ref.totalMarked ?? 0
          },
          feeStats: feeRes.data || { totalCollected: 0, totalPending: 0, totalExpected: 0 },
          chartSeries: ov.chartSeries || { '7d': [], '30d': [], '90d': [] },
          termAverage: ov.termAverage ?? 0,
          divisions: ov.divisions || [],
          classSummary: ov.classSummary || [],
          recentAbsences: ov.recentAbsences || [],
          recentFees: recentFeesRes.data?.fees || [],
          homeworkTotal: hwRes.data?.total ?? (hwRes.data?.homework?.length || 0),
          examTotal: examRes.data?.total ?? (examRes.data?.exams?.length || 0),
          recentHomework: hwRes.data?.homework || [],
          upcomingExams: examRes.data?.exams || [],
          notices: noticeRes.data || []
        });
      } else if (isTeacher) {
        const [studentsRes, attendRes, hwRes, examRes, noticeRes] = await Promise.all([
          studentAPI.getAll({ limit: 1000 }),
          attendanceAPI.getOverview(),
          homeworkAPI.getAll({ limit: 4 }),
          examAPI.getAll({ limit: 4 }),
          noticeAPI.getAll({ limit: 4, publishedOnly: true })
        ]);

        const fetchedStudents = studentsRes.data?.students || [];
        const totalStudents = studentsRes.data?.total ?? fetchedStudents.length;
        const activeStudents = fetchedStudents.filter((s) => s.status !== 'Inactive').length || totalStudents;

        const ov = attendRes.data || {};
        const hasToday = (ov.totalMarked ?? 0) > 0;
        const ref = hasToday ? ov : (ov.referenceSummary || ov);
        const attendanceDateLabel = hasToday
          ? "Today's Roll Call"
          : ov.referenceDate
          ? `Latest (${formatDate(ov.referenceDate)})`
          : 'Recent Roll Call';

        setStaffData((prev) => ({
          ...prev,
          totalStudents,
          activeStudents,
          attendanceRate: ov.overallPercentage ?? 0,
          attendanceDateLabel,
          todayAttendance: {
            present: ref.presentCount ?? 0,
            absent: ref.absentCount ?? 0,
            late: ref.lateCount ?? 0,
            totalMarked: ref.totalMarked ?? 0
          },
          chartSeries: ov.chartSeries || { '7d': [], '30d': [], '90d': [] },
          termAverage: ov.termAverage ?? 0,
          divisions: ov.divisions || [],
          classSummary: ov.classSummary || [],
          recentAbsences: ov.recentAbsences || [],
          homeworkTotal: hwRes.data?.total ?? (hwRes.data?.homework?.length || 0),
          examTotal: examRes.data?.total ?? (examRes.data?.exams?.length || 0),
          recentHomework: hwRes.data?.homework || [],
          upcomingExams: examRes.data?.exams || [],
          notices: noticeRes.data || []
        }));
      } else if (isParent || isStudent) {
        const targetId = isParent ? activeChild?._id : 'me';
        if (isParent && !targetId) {
          const noticeRes = await noticeAPI.getAll({ limit: 4, publishedOnly: true }).catch(() => ({ data: [] }));
          setPersonalData((prev) => ({ ...prev, notices: noticeRes.data || [] }));
          return;
        }

        const now = new Date();
        const feeParams = isParent ? { studentId: targetId } : {};
        const hwParams = isParent && activeChild?.classGrade ? { classGrade: activeChild.classGrade, limit: 4 } : { limit: 4 };
        const examParams = isParent && activeChild?.classGrade ? { classGrade: activeChild.classGrade, limit: 4 } : { limit: 4 };

        const [attendRes, feeRes, hwRes, examRes, noticeRes, parentAlertRes] = await Promise.all([
          attendanceAPI.getStudentSummary(targetId, { month: now.getMonth() + 1, year: now.getFullYear() }),
          feeAPI.getAll(feeParams),
          homeworkAPI.getAll(hwParams),
          examAPI.getAll(examParams),
          noticeAPI.getAll({ limit: 4, publishedOnly: true }),
          isParent ? parentNotificationAPI.getAll({ limit: 8 }).catch(() => ({ data: [] })) : Promise.resolve({ data: [] })
        ]);
        if (isParent && Array.isArray(parentAlertRes?.data)) {
          setParentAlerts(parentAlertRes.data);
        }

        const attData = attendRes.data || {};
        const annual = attData.annualTotals || {};
        const summary = attData.summary || {};
        const fees = feeRes.data?.fees || [];
        const totalFees = fees.reduce((s, f) => s + (Number(f.totalAmount) || 0), 0);
        const paidFees = fees.reduce((s, f) => s + (Number(f.paidAmount) || 0), 0);
        const pendingFees = fees
          .filter((f) => f.status !== 'Paid')
          .reduce((s, f) => s + Math.max(0, Number(f.remainingAmount ?? ((f.totalAmount || 0) - (f.paidAmount || 0)))), 0);
        const feePaidPct = totalFees > 0 ? Math.round((paidFees / totalFees) * 100) : 100;

        const nonWeekendRecords = (attData.records || []).filter((r) => !r.isWeekend && r.status !== 'Weekend');
        const latestRec = nonWeekendRecords[nonWeekendRecords.length - 1];

        setPersonalData({
          studentName: attData.student?.name || activeChild?.name || user?.name || 'Student',
          classGrade: attData.student?.classGrade || activeChild?.classGrade || '',
          attendancePercentage: annual.percentage ?? summary.percentage ?? 0,
          presentDays: annual.presentDays ?? summary.present ?? 0,
          absentDays: annual.absentDays ?? summary.absent ?? 0,
          lateDays: annual.lateDays ?? summary.late ?? 0,
          todayStatus: latestRec?.status || 'Present',
          pendingFees,
          paidFees,
          totalFees,
          feePaidPct,
          homeworkCount: hwRes.data?.total ?? (hwRes.data?.homework?.length || 0),
          examCount: examRes.data?.total ?? (examRes.data?.exams?.length || 0),
          monthlyBreakdown: attData.monthlyBreakdown || [],
          recentFees: fees.slice(0, 3),
          recentHomework: hwRes.data?.homework || [],
          upcomingExams: examRes.data?.exams || [],
          notices: noticeRes.data || []
        });
      }
    } catch (err) {
      console.warn('Dashboard fetch error:', err.message);
    } finally {
      setLoading(false);
    }
  };

  if (loading) {
    return <Loader message="Loading SchoolSphere analytics..." />;
  }

  const schoolName = settings.schoolName || 'SchoolSphere International Academy';

  const greetingTime = (() => {
    const hour = new Date().getHours();
    if (hour < 12) return 'Good morning';
    if (hour < 17) return 'Good afternoon';
    return 'Good evening';
  })();

  const scheduleState = getCurrentScheduleState();

  // Build role-scoped KPI cards cleanly
  const feeTotalCollected = staffData.feeStats.totalCollected ?? 0;
  const feeTotalPending = staffData.feeStats.totalPending ?? 0;
  const feeTotalExpected = staffData.feeStats.totalExpected ?? (feeTotalCollected + feeTotalPending);
  const feeSettledPct = feeTotalExpected > 0 ? Math.round((feeTotalCollected / feeTotalExpected) * 1000) / 10 : 100;
  const activeStudentPct = staffData.totalStudents > 0 ? Math.round((staffData.activeStudents / staffData.totalStudents) * 100) : 0;
  const facultyPct = staffData.totalTeachers > 0 ? Math.round((staffData.facultyOnDuty / staffData.totalTeachers) * 100) : 0;

  const kpiCards = isAdminRole
    ? [
        {
          key: 'enrolled',
          label: 'Total Enrolled',
          value: staffData.totalStudents,
          badge: `${staffData.activeStudents} Active`,
          footerLabel: 'Active in Session',
          footerValue: `${staffData.activeStudents} / ${staffData.totalStudents}`,
          barPct: activeStudentPct,
          icon: GraduationCap,
          highlight: false,
          onClick: () => navigate('/students'),
          title: 'View enrolled students'
        },
        {
          key: 'attendance',
          label: 'Attendance Rate',
          value: `${staffData.attendanceRate}%`,
          badge: staffData.attendanceRate >= 90 ? 'Target Met' : staffData.todayAttendance.totalMarked > 0 ? 'Attention' : 'Awaiting Mark',
          footerLabel: staffData.attendanceDateLabel,
          footerValue: `${staffData.todayAttendance.present} Present • ${staffData.todayAttendance.absent} Absent`,
          barPct: staffData.attendanceRate,
          icon: CalendarCheck,
          highlight: false,
          onClick: () => navigate('/attendance'),
          title: 'View attendance register'
        },
        {
          key: 'faculty',
          label: 'Faculty On Duty',
          value: `${staffData.facultyOnDuty} / ${staffData.totalTeachers}`,
          badge: `${facultyPct}% Active`,
          footerLabel: 'Faculty Roster',
          footerValue: `${staffData.departmentCount || 1} Departments`,
          barPct: facultyPct,
          icon: Users,
          highlight: true,
          onClick: () => navigate('/teachers'),
          title: 'View faculty directory'
        },
        {
          key: 'fees',
          label: 'Fee Realization',
          value: formatCurrency(feeTotalCollected),
          badge: `${feeSettledPct}% Settled`,
          footerLabel: 'Outstanding Dues',
          footerValue: formatCurrency(feeTotalPending),
          barPct: feeSettledPct,
          icon: CreditCard,
          highlight: false,
          onClick: () => navigate('/fees'),
          title: 'View fee records and invoices'
        }
      ]
    : isTeacher
    ? [
        {
          key: 'attendance',
          label: 'Attendance Rate',
          value: `${staffData.attendanceRate}%`,
          badge: staffData.attendanceRate >= 90 ? 'Target Met' : staffData.todayAttendance.totalMarked > 0 ? 'Attention' : 'Awaiting Mark',
          footerLabel: staffData.attendanceDateLabel,
          footerValue: `${staffData.todayAttendance.present} Present • ${staffData.todayAttendance.absent} Absent`,
          barPct: staffData.attendanceRate,
          icon: CalendarCheck,
          highlight: false,
          onClick: () => navigate('/attendance'),
          title: 'Open student attendance register'
        },
        {
          key: 'enrolled',
          label: 'Total Students',
          value: staffData.totalStudents,
          badge: `${staffData.activeStudents} Active`,
          footerLabel: 'Divisions Covered',
          footerValue: `${staffData.divisions.length} Sections`,
          barPct: activeStudentPct,
          icon: GraduationCap,
          highlight: false,
          onClick: () => navigate('/students'),
          title: 'View enrolled students'
        },
        {
          key: 'homework',
          label: 'Assigned Coursework',
          value: staffData.homeworkTotal,
          badge: 'My Classes',
          footerLabel: 'Active Submissions',
          footerValue: `${staffData.recentHomework.length} Recent Tasks`,
          barPct: staffData.homeworkTotal > 0 ? 100 : 0,
          icon: BookOpen,
          highlight: true,
          onClick: () => navigate('/homework'),
          title: 'Manage coursework & homework'
        },
        {
          key: 'exams',
          label: 'Term Assessments',
          value: staffData.examTotal,
          badge: 'Scheduled',
          footerLabel: 'Question Papers',
          footerValue: `${staffData.upcomingExams.length} Listed`,
          barPct: staffData.examTotal > 0 ? 100 : 0,
          icon: FileSpreadsheet,
          highlight: false,
          onClick: () => navigate('/exams'),
          title: 'Manage term exams'
        }
      ]
    : [
        {
          key: 'attendance',
          label: isParent ? `${personalData.studentName || 'Child'} Attendance` : 'My Attendance Rate',
          value: `${personalData.attendancePercentage}%`,
          badge: personalData.todayStatus,
          footerLabel: 'Annual Record',
          footerValue: `${personalData.presentDays} Present • ${personalData.absentDays} Absent`,
          barPct: personalData.attendancePercentage,
          icon: CalendarCheck,
          highlight: false,
          onClick: () => navigate('/attendance'),
          title: 'View complete attendance sheet'
        },
        {
          key: 'fees',
          label: isParent ? 'Child Fee Dues' : 'My Fee Balance',
          value: formatCurrency(personalData.pendingFees),
          badge: personalData.pendingFees === 0 ? 'All Cleared' : 'Payment Due',
          footerLabel: 'Total Paid',
          footerValue: `${formatCurrency(personalData.paidFees)} / ${formatCurrency(personalData.totalFees)}`,
          barPct: personalData.feePaidPct,
          icon: CreditCard,
          highlight: true,
          onClick: () => navigate('/fees'),
          title: 'View fees and receipts'
        },
        {
          key: 'homework',
          label: 'Active Homework',
          value: personalData.homeworkCount,
          badge: personalData.classGrade || 'Assigned',
          footerLabel: 'Class Coursework',
          footerValue: `${personalData.recentHomework.length} Listed`,
          barPct: personalData.homeworkCount > 0 ? 100 : 0,
          icon: BookOpen,
          highlight: false,
          onClick: () => navigate('/homework'),
          title: 'View homework assignments'
        },
        {
          key: 'exams',
          label: 'Upcoming Exams',
          value: personalData.examCount,
          badge: personalData.classGrade || 'Schedule',
          footerLabel: 'Term Assessments',
          footerValue: `${personalData.upcomingExams.length} Listed`,
          barPct: personalData.examCount > 0 ? 100 : 0,
          icon: FileSpreadsheet,
          highlight: false,
          onClick: () => navigate('/exams'),
          title: 'View exams and results'
        }
      ];

  // Role-scoped Campus Quick Hub items
  const quickHubItems = [
    { to: '/attendance', label: isParent ? 'Child Attendance' : isStudent ? 'My Attendance' : 'Attendance', icon: CalendarCheck, show: true },
    { to: '/teacher-attendance', label: 'Teacher Attendance', icon: Users, show: role === 'super_admin' },
    { to: '/fees', label: isParent ? 'Child Fees' : isStudent ? 'My Fees' : 'Fee Ledger', icon: CreditCard, show: ['super_admin', 'admin', 'principal', 'parent', 'student'].includes(role) },
    { to: '/payroll', label: 'Teacher Fees', icon: CreditCard, show: isAdminRole },
    { to: '/homework', label: 'Homework', icon: BookOpen, show: true },
    { to: '/exams', label: 'Exams', icon: FileSpreadsheet, show: true },
    { to: '/transport', label: 'Transport', icon: Bus, show: ['super_admin', 'admin', 'principal', 'parent', 'student'].includes(role) },
    { to: '/chat', label: 'Chat AI', icon: MessageSquare, show: true }
  ].filter((item) => item.show);

  // Scoped Action Queue built strictly from live data
  const actionQueue = (() => {
    const items = [];
    if (isStaff) {
      if (staffData.recentAbsences.length > 0) {
        const firstAbs = staffData.recentAbsences[0];
        items.push({
          id: 'abs-alert',
          tag: 'Attendance',
          title: `${staffData.recentAbsences.length} Recent Absence${staffData.recentAbsences.length > 1 ? 's' : ''}`,
          desc: `${firstAbs.studentName} (${firstAbs.classGrade}-${firstAbs.section}) marked absent on ${formatDate(firstAbs.date)}.`,
          link: '/attendance',
          action: 'Open Register'
        });
      }
      if (isAdminRole && feeTotalPending > 0) {
        items.push({
          id: 'fee-alert',
          tag: 'Finance',
          title: 'Pending Fee Balance',
          desc: `${formatCurrency(feeTotalPending)} total tuition dues remaining across open invoices.`,
          link: '/fees',
          action: 'Review Dues'
        });
      }
      if (staffData.upcomingExams.length > 0) {
        const nextEx = staffData.upcomingExams[0];
        items.push({
          id: 'exam-alert',
          tag: 'Academics',
          title: nextEx.title || 'Scheduled Assessment',
          desc: `${nextEx.classGrade} • ${nextEx.subject} scheduled for ${formatDate(nextEx.startDate || nextEx.date)}.`,
          link: '/exams',
          action: 'Inspect Paper'
        });
      }
    } else {
      if (personalData.pendingFees > 0) {
        items.push({
          id: 'my-fee-due',
          tag: 'Fee Notice',
          title: `${isParent ? 'Child Fee Due' : 'Fee Payment Due'}: ${formatCurrency(personalData.pendingFees)}`,
          desc: `Pending invoice balance for ${personalData.studentName}. Clear online from your fee ledger.`,
          link: '/fees',
          action: 'Pay Now'
        });
      }
      if (personalData.absentDays > 0) {
        items.push({
          id: 'my-abs',
          tag: 'Attendance',
          title: `${personalData.absentDays} Annual Absence${personalData.absentDays > 1 ? 's' : ''}`,
          desc: `Attendance stands at ${personalData.attendancePercentage}%. Review day-by-day sheet details.`,
          link: '/attendance',
          action: 'View Sheet'
        });
      }
      if (personalData.recentHomework.length > 0) {
        const hw = personalData.recentHomework[0];
        items.push({
          id: 'my-hw',
          tag: 'Homework',
          title: hw.title,
          desc: `${hw.classGrade} • ${hw.subject} — Due ${formatDate(hw.dueDate)}.`,
          link: '/homework',
          action: 'Open Task'
        });
      }
    }
    return items.slice(0, 3);
  })();

  // Scoped Live Activity Stream built strictly from live data (zero other-student PII for Parent/Student!)
  const activityStream = (() => {
    const events = [];
    if (isAdminRole) {
      staffData.recentFees
        .filter((f) => (f.paidAmount || 0) > 0)
        .slice(0, 2)
        .forEach((f, idx) => {
          events.push({
            id: `fee-${f._id || idx}`,
            title: 'Tuition Payment Recorded',
            desc: `${f.studentId?.name || 'Student'} (${f.classGrade || 'Class'}) paid ${formatCurrency(f.paidAmount)}`,
            time: formatDate(f.paymentDate || f.updatedAt || f.createdAt),
            icon: CreditCard,
            color: 'bg-[#FFF0EB] text-[#FF5E3A] border-[#FEEAE1]'
          });
        });
    }
    const hwSource = isStaff ? staffData.recentHomework : personalData.recentHomework;
    if (hwSource.length > 0) {
      const hw = hwSource[0];
      events.push({
        id: `hw-${hw._id}`,
        title: 'Coursework Assigned',
        desc: `${hw.title} (${hw.classGrade} • ${hw.subject})`,
        time: formatDate(hw.createdAt || hw.dueDate),
        icon: BookOpen,
        color: 'bg-[#FFF5F0] text-[#E04826] border-[#FFD5C5]'
      });
    }
    const noticeSource = isStaff ? staffData.notices : personalData.notices;
    if (noticeSource.length > 0) {
      const n = noticeSource[0];
      events.push({
        id: `notice-${n._id}`,
        title: `Circular: ${n.type || 'Notice'}`,
        desc: n.title,
        time: formatDate(n.createdAt),
        icon: Bell,
        color: 'bg-orange-50 text-orange-700 border-orange-200'
      });
    }
    if (!isStaff && personalData.recentFees.length > 0) {
      const f = personalData.recentFees[0];
      events.push({
        id: `my-fee-${f._id}`,
        title: f.status === 'Paid' ? 'Fee Receipt Settled' : 'Fee Invoice Active',
        desc: `${f.month || 'Term Fee'} — Paid ${formatCurrency(f.paidAmount || 0)} (${f.status})`,
        time: formatDate(f.paymentDate || f.updatedAt || f.createdAt),
        icon: CreditCard,
        color: 'bg-[#FFF0EB] text-[#FF5E3A] border-[#FEEAE1]'
      });
    }
    if (isStaff && staffData.todayAttendance.totalMarked > 0) {
      events.push({
        id: 'att-sync',
        title: 'Attendance Roll Call Synced',
        desc: `${staffData.todayAttendance.present} Present, ${staffData.todayAttendance.absent} Absent (${staffData.attendanceDateLabel})`,
        time: 'Live',
        icon: CalendarCheck,
        color: 'bg-amber-50 text-amber-700 border-amber-200'
      });
    }
    return events.slice(0, 4);
  })();

  // Chart data: real telemetry for staff, real 12-month trend for parent/student
  const activeChartData = isStaff
    ? staffData.chartSeries[chartPeriod] || []
    : (personalData.monthlyBreakdown || []).map((m) => ({
        name: (m.monthName || '').slice(0, 3),
        rate: m.percentage ?? 0
      }));

  const currentHomeworkList = isStaff ? staffData.recentHomework : personalData.recentHomework;
  const currentExamsList = isStaff ? staffData.upcomingExams : personalData.upcomingExams;
  const currentNoticesList = isStaff ? staffData.notices : personalData.notices;

  // Sheet table calculations for staff
  const activeSheetRows =
    activeSheet === 'sheet2'
      ? staffData.classSummary
      : staffData.divisions;

  const sheetTotals = activeSheetRows.reduce(
    (acc, row) => {
      if (activeSheet === 'sheet3') {
        acc.present += row.monthPresent || 0;
        acc.total += row.monthSessions || 0;
      } else {
        acc.present += row.present || 0;
        acc.total += row.marked || row.total || 0;
      }
      return acc;
    },
    { present: 0, total: 0 }
  );
  const sheetFooterPct = sheetTotals.total > 0 ? Math.round((sheetTotals.present / sheetTotals.total) * 100) : 0;

  return (
    <div className="space-y-6">
      {/* ======================================================== */}
      {/* 1. COMPACT GREETING & CORAL ACTION TOOLBAR               */}
      {/* ======================================================== */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-1 animate-fade-up">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="text-sm sm:text-base font-extrabold text-slate-900 tracking-tight whitespace-nowrap">
            {greetingTime}, <span className="text-[#FF5E3A]">{user?.name || 'Member'}</span>
          </span>
          {isParent && activeChild && (
            <span className="px-3 py-1 rounded-full bg-[#0F172A] text-white font-bold text-xs shadow-xs whitespace-nowrap">
              Child: {activeChild.name} ({activeChild.classGrade} - {activeChild.section})
            </span>
          )}
          <span className="px-3 py-1 rounded-full bg-[#FFF0EB] text-[#FF5E3A] font-bold text-xs border border-[#FEEAE1] shadow-xs whitespace-nowrap">
            Session {settings.academicYear || '2026–2027'}
          </span>
          <span className="inline-flex items-center gap-2 text-xs text-[#FF5E3A] font-semibold px-3 py-1 rounded-full bg-[#FFF0EB] border border-[#FEEAE1] shadow-xs whitespace-nowrap">
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#FF5E3A] opacity-75" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-[#FF5E3A]" />
            </span>
            <span>{schoolName.split(' ')[0]} Live</span>
          </span>
        </div>

        {/* Quick Top Actions in Signature Coral Orange */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isAdminRole && (
            <>
              <Link
                to="/attendance"
                className="flex items-center gap-1.5 px-4 py-2 bg-[#FF5E3A] hover:bg-[#E04826] text-white text-xs font-bold rounded-xl shadow-md shadow-[#FF5E3A]/25 border border-[#FF8C70] spring-lift-sm whitespace-nowrap"
              >
                <CalendarCheck className="w-4 h-4" />
                <span>Take Attendance</span>
              </Link>
              <Link
                to="/communications"
                className="flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-[#FFF0EB] text-[#1E232F] text-xs font-bold rounded-xl border border-[#FEEAE1] shadow-xs spring-lift-sm whitespace-nowrap"
              >
                <Send className="w-3.5 h-3.5 text-[#FF5E3A]" />
                <span>Broadcast</span>
              </Link>
              <Link
                to="/reports"
                className="flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-xl border border-slate-200 spring-lift-sm group whitespace-nowrap"
              >
                <span>Audit Report</span>
                <ChevronRight className="w-3.5 h-3.5 text-slate-400 group-hover:translate-x-1 transition-transform" />
              </Link>
            </>
          )}

          {isTeacher && (
            <>
              <Link
                to="/attendance"
                className="flex items-center gap-1.5 px-4 py-2 bg-[#FF5E3A] hover:bg-[#E04826] text-white text-xs font-bold rounded-xl shadow-md shadow-[#FF5E3A]/25 border border-[#FF8C70] spring-lift-sm whitespace-nowrap"
              >
                <CalendarCheck className="w-4 h-4" />
                <span>Mark Attendance</span>
              </Link>
              <Link
                to="/homework"
                className="flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-[#FFF0EB] text-[#1E232F] text-xs font-bold rounded-xl border border-[#FEEAE1] spring-lift-sm whitespace-nowrap"
              >
                <BookOpen className="w-3.5 h-3.5 text-[#FF5E3A]" />
                <span>Assign Homework</span>
              </Link>
            </>
          )}

          {isParent && (
            <>
              <Link
                to="/attendance"
                className="flex items-center gap-1.5 px-4 py-2 bg-[#FF5E3A] hover:bg-[#E04826] text-white text-xs font-bold rounded-xl shadow-md shadow-[#FF5E3A]/25 border border-[#FF8C70] spring-lift-sm whitespace-nowrap"
              >
                <CalendarCheck className="w-4 h-4" />
                <span>Child Attendance</span>
              </Link>
              <Link
                to="/fees"
                className="flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-[#FFF0EB] text-[#1E232F] text-xs font-bold rounded-xl border border-[#FEEAE1] spring-lift-sm whitespace-nowrap"
              >
                <CreditCard className="w-3.5 h-3.5 text-[#FF5E3A]" />
                <span>Pay Fees</span>
              </Link>
              <Link
                to="/chat"
                className="flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-[#FFF0EB] text-[#1E232F] text-xs font-bold rounded-xl border border-[#FEEAE1] spring-lift-sm whitespace-nowrap"
              >
                <MessageSquare className="w-3.5 h-3.5 text-[#FF5E3A]" />
                <span>Chat Room</span>
              </Link>
            </>
          )}

          {isStudent && (
            <>
              <Link
                to="/attendance"
                className="flex items-center gap-1.5 px-4 py-2 bg-[#FF5E3A] hover:bg-[#E04826] text-white text-xs font-bold rounded-xl shadow-md shadow-[#FF5E3A]/25 border border-[#FF8C70] spring-lift-sm whitespace-nowrap"
              >
                <CalendarCheck className="w-4 h-4" />
                <span>My Attendance</span>
              </Link>
              <Link
                to="/exams"
                className="flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-[#FFF0EB] text-[#1E232F] text-xs font-bold rounded-xl border border-[#FEEAE1] spring-lift-sm whitespace-nowrap"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-[#FF5E3A]" />
                <span>My Exam Results</span>
              </Link>
              <Link
                to="/chat"
                className="flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-[#FFF0EB] text-[#1E232F] text-xs font-bold rounded-xl border border-[#FEEAE1] spring-lift-sm whitespace-nowrap"
              >
                <MessageSquare className="w-3.5 h-3.5 text-[#FF5E3A]" />
                <span>Chat Room</span>
              </Link>
            </>
          )}
        </div>
      </div>

      {/* ======================================================== */}
      {/* 2. ROLE-SCOPED TOP 4 KPI CARDS                           */}
      {/* ======================================================== */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {kpiCards.map((card, idx) => {
          const IconComp = card.icon;
          const isCoral = card.highlight;
          return (
            <div
              key={card.key}
              onClick={card.onClick}
              title={card.title}
              className={`${
                isCoral
                  ? 'bg-gradient-to-br from-[#FF5E3A] via-[#E04826] to-[#C84222] border-[#FF8C70]/40 shadow-[#FF5E3A]/25'
                  : 'bg-gradient-to-br from-[#1E232F] via-[#2A3142] to-[#1E232F] border-slate-700/60 shadow-slate-900/10'
              } text-white rounded-2xl p-5 border shadow-lg relative overflow-hidden group flex flex-col justify-between spring-lift shimmer-hover animate-fade-up delay-${idx + 1} cursor-pointer`}
            >
              <div
                className={`absolute -right-6 -bottom-6 w-28 h-28 rounded-full ${
                  isCoral ? 'bg-white/15' : 'bg-[#FF5E3A]/10'
                } blur-2xl pointer-events-none group-hover:scale-125 transition-transform duration-700`}
              />
              <div>
                <div className="flex items-center justify-between mb-3 gap-2">
                  <span
                    className={`text-xs font-bold uppercase tracking-wider truncate ${
                      isCoral ? 'text-orange-100' : 'text-slate-300'
                    }`}
                  >
                    {card.label}
                  </span>
                  <div
                    className={`w-10 h-10 rounded-xl ${
                      isCoral ? 'bg-white/20 border-white/30' : 'bg-white/10 border-white/15'
                    } border text-white flex items-center justify-center group-hover:scale-110 group-hover:rotate-6 transition-all duration-300 shadow-sm shrink-0`}
                  >
                    <IconComp className="w-5 h-5 text-white" />
                  </div>
                </div>
                <div className="flex items-baseline justify-between gap-2 flex-wrap">
                  <h3 className="text-3xl font-black text-white tracking-tight">{card.value}</h3>
                  <span
                    className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border shrink-0 group-hover:scale-105 transition-transform inline-flex items-center gap-0.5 ${
                      isCoral
                        ? 'text-white bg-white/25 border-white/30'
                        : 'text-orange-300 bg-white/10 border-white/20'
                    }`}
                  >
                    {card.key === 'enrolled' && <ArrowUpRight className="w-3 h-3" />}
                    {card.badge}
                  </span>
                </div>
              </div>
              <div className={`mt-4 pt-3 border-t ${isCoral ? 'border-orange-400/30' : 'border-slate-700/60'}`}>
                <div
                  className={`flex items-center justify-between text-xs mb-1.5 font-medium gap-2 ${
                    isCoral ? 'text-orange-100' : 'text-slate-300'
                  }`}
                >
                  <span className="truncate">{card.footerLabel}</span>
                  <span className="font-bold text-white whitespace-nowrap">{card.footerValue}</span>
                </div>
                <div
                  className={`w-full h-1.5 rounded-full overflow-hidden border ${
                    isCoral ? 'bg-orange-950/40 border-white/20' : 'bg-slate-950/60 border-slate-700/40'
                  }`}
                >
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-white via-orange-200 to-[#FF5E3A] transition-all duration-1000 ease-out"
                    style={{ width: mounted ? `${Math.min(100, Math.max(0, card.barPct))}%` : '0%' }}
                  />
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* ======================================================== */}
      {/* 3. OPERATIONAL HUB DOCK (ROLE-SCOPED)                    */}
      {/* ======================================================== */}
      <div className="bg-gradient-to-r from-[#1E232F] via-[#2A3142] to-[#1E232F] rounded-2xl p-3 sm:p-4 border border-[#FFD5C5]/30 text-white shadow-md shadow-slate-900/10 flex flex-wrap items-center justify-between gap-3 animate-fade-up delay-2">
        <div className="flex items-center gap-2 px-2 text-xs font-extrabold uppercase tracking-wider text-orange-300 whitespace-nowrap">
          <Layers className="w-4 h-4 text-[#FF5E3A] animate-pulse" />
          <span>Campus Quick Hub</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {quickHubItems.map((item) => {
            const IconComp = item.icon;
            return (
              <Link
                key={item.to}
                to={item.to}
                className="px-3.5 py-1.5 rounded-xl bg-white/10 hover:bg-[#FF5E3A] text-white text-xs font-semibold border border-white/15 hover:border-[#FF5E3A] spring-lift-sm flex items-center gap-1.5 group cursor-pointer transition-all duration-200 whitespace-nowrap"
              >
                <IconComp className="w-3.5 h-3.5 text-orange-300 group-hover:text-white group-hover:scale-110 transition-transform" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </div>
      </div>

      {/* ======================================================== */}
      {/* 4. MAIN OPERATIONAL GRID (CHARTS & SCHEDULE)             */}
      {/* ======================================================== */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column (8 cols) */}
        <div className="lg:col-span-8 space-y-6">
          {/* Analytics Telemetry Chart */}
          <div className="bg-white rounded-2xl p-6 border border-slate-200/80 shadow-[0_2px_12px_-4px_rgba(0,0,0,0.04)] hover:shadow-lg transition-all duration-300 animate-fade-up delay-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6">
              <div>
                <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                  <Activity className="w-4 h-4 text-[#FF5E3A] animate-pulse" />
                  <span>
                    {isStaff
                      ? 'Attendance Analytics Telemetry'
                      : isParent
                      ? `${personalData.studentName || 'Child'} Attendance Trend`
                      : 'My Monthly Attendance Trend'}
                  </span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {isStaff
                    ? 'Live campus presence computed from recorded attendance sessions'
                    : `12-month attendance presence curve for ${personalData.studentName || 'student'}`}
                </p>
              </div>

              {isStaff && (
                <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-xl border border-slate-200/60 text-xs self-start sm:self-auto">
                  {['7d', '30d', '90d'].map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setChartPeriod(p)}
                      className={`px-3 py-1 rounded-lg font-bold transition-all duration-200 cursor-pointer ${
                        chartPeriod === p
                          ? 'bg-[#FF5E3A] text-white shadow-sm shadow-[#FF5E3A]/30 scale-105'
                          : 'text-slate-600 hover:text-[#FF5E3A] hover:bg-white/60'
                      }`}
                    >
                      {p.toUpperCase()}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {activeChartData.length === 0 ? (
              <div className="h-64 flex items-center justify-center text-xs text-slate-400 bg-slate-50 rounded-xl border border-dashed border-slate-200">
                No attendance telemetry recorded for this period yet.
              </div>
            ) : (
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={activeChartData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                    <defs>
                      <linearGradient id="coralOrangeGradient" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#FF5E3A" stopOpacity={0.35} />
                        <stop offset="95%" stopColor="#FF5E3A" stopOpacity={0.0} />
                      </linearGradient>
                    </defs>
                    <XAxis
                      dataKey="name"
                      stroke="#94A3B8"
                      fontSize={11}
                      tickLine={false}
                      axisLine={{ stroke: '#E2E8F0' }}
                    />
                    <YAxis
                      domain={[0, 100]}
                      stroke="#94A3B8"
                      fontSize={11}
                      tickLine={false}
                      axisLine={false}
                      tickFormatter={(val) => `${val}%`}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#FFFFFF',
                        borderRadius: '12px',
                        border: '1.5px solid #FFD5C5',
                        boxShadow: '0 8px 24px rgba(255, 94, 58, 0.15)',
                        fontSize: '12px',
                        color: '#1E232F',
                        fontWeight: 'bold'
                      }}
                      formatter={(val) => [`${val}% Presence`, 'Attendance Rate']}
                    />
                    <Area
                      type="monotone"
                      dataKey="rate"
                      stroke="#FF5E3A"
                      strokeWidth={3}
                      fillOpacity={1}
                      fill="url(#coralOrangeGradient)"
                      isAnimationActive={true}
                      animationDuration={1000}
                      animationEasing="ease-out"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            )}

            <div className="pt-4 mt-2 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500 font-medium">
              <span>
                {isStaff ? '90-Day Recorded Average:' : 'Annual Average:'}{' '}
                <strong className="text-[#FF5E3A] font-bold">
                  {isStaff ? staffData.termAverage : personalData.attendancePercentage}%
                </strong>
              </span>
              <span>
                Regulatory Standard: <strong className="text-slate-700 font-bold">95.0%+</strong>
              </span>
            </div>
          </div>

          {/* Staff: Divisional Roll Call Register (Live DB + Working Sheet Tabs) */}
          {isStaff ? (
            <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-[0_2px_12px_-4px_rgba(0,0,0,0.04)] hover:shadow-lg transition-all duration-300 animate-fade-up delay-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4 pb-3 border-b border-slate-200">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-[#0F172A] text-[#FF5E3A] flex items-center justify-center shadow-sm border border-slate-800 shrink-0">
                    <FileSpreadsheet className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-sm font-black text-[#0F172A] tracking-tight">
                        Divisional Roll Call Register &bull; Sheet View
                      </h3>
                      <span className="px-2 py-0.5 rounded bg-[#FFF0EB] text-[#FF5E3A] font-mono font-extrabold text-[10px] border border-[#FFD5C5]">
                        LIVE DATABASE
                      </span>
                    </div>
                    <p className="text-[11px] font-mono text-slate-500 mt-0.5">
                      Formula: <span className="text-[#FF5E3A] font-bold">fx = (Present + Late) / Marked &times; 100</span> &bull; {staffData.attendanceDateLabel}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 font-mono text-[11px] font-bold border border-slate-200 whitespace-nowrap">
                    <span>Σ Quorum:</span>
                    <span className="text-[#FF5E3A] font-black">{sheetFooterPct}%</span>
                  </span>
                  <Link
                    to="/attendance"
                    className="group flex items-center gap-1.5 px-3 py-1.5 bg-[#0F172A] hover:bg-[#FF5E3A] text-white text-xs font-bold rounded-lg border border-slate-900 hover:border-[#FF5E3A] transition-colors shadow-xs whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5 text-[#FF5E3A] group-hover:text-white" />
                    <span>Full Register</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
              </div>

              <div className="border border-slate-300 rounded-xl overflow-hidden shadow-xs bg-white">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse font-sans text-xs">
                    <thead>
                      <tr className="bg-[#0F172A] text-white border-b-2 border-[#FF5E3A] text-[11px] font-bold uppercase tracking-wider select-none whitespace-nowrap">
                        <th className="py-2.5 px-2 text-center font-mono text-[10px] text-slate-400 border-r border-slate-800 w-10">#</th>
                        <th className="py-2.5 px-3 border-r border-slate-800">
                          {activeSheet === 'sheet2' ? 'Class Grade' : 'Class & Section'}
                        </th>
                        <th className="py-2.5 px-3 border-r border-slate-800">Faculty Lead</th>
                        <th className="py-2.5 px-3 text-center border-r border-slate-800">
                          {activeSheet === 'sheet3' ? 'Month Present / Sessions' : 'Present / Marked'}
                        </th>
                        <th className="py-2.5 px-3 border-r border-slate-800">Presence Ratio</th>
                        <th className="py-2.5 px-3 text-center">Status</th>
                      </tr>
                    </thead>
                    <tbody className="text-xs">
                      {activeSheetRows.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-8 text-center text-slate-400">
                            No student division records found.
                          </td>
                        </tr>
                      ) : (
                        activeSheetRows.map((row, idx) => {
                          const pCount = activeSheet === 'sheet3' ? row.monthPresent : row.present;
                          const denom = activeSheet === 'sheet3' ? row.monthSessions : (row.marked || row.total);
                          const absCount = activeSheet === 'sheet3' ? row.monthAbsent : row.absent;
                          const rowRate = activeSheet === 'sheet3' ? row.monthRate : row.rate;
                          return (
                            <tr
                              key={row.name || idx}
                              className={`border-b border-slate-200 transition-colors ${
                                idx % 2 === 0 ? 'bg-white' : 'bg-slate-50/70'
                              } hover:bg-[#FFF0EB]/50 group`}
                            >
                              <td className="py-2.5 px-2 text-center font-mono text-[11px] font-bold text-slate-500 bg-slate-100/90 border-r border-slate-300 select-none">
                                {idx + 1}
                              </td>
                              <td className="py-2.5 px-3 font-bold text-[#0F172A] border-r border-slate-200 group-hover:text-[#FF5E3A] transition-colors whitespace-nowrap">
                                <div className="flex items-center gap-1.5 font-mono">
                                  <span className="w-2 h-2 rounded-full bg-[#FF5E3A] shrink-0" />
                                  <span>{row.name}</span>
                                </div>
                              </td>
                              <td className="py-2.5 px-3 border-r border-slate-200 whitespace-nowrap">
                                <div className="flex items-center gap-2">
                                  <span className="w-6 h-6 rounded bg-[#0F172A] text-white font-black text-[10px] flex items-center justify-center shadow-xs border border-slate-700 shrink-0">
                                    {row.initials}
                                  </span>
                                  <span className="text-slate-800 font-semibold">{row.teacher}</span>
                                </div>
                              </td>
                              <td className="py-2.5 px-3 text-center font-mono font-bold text-slate-900 border-r border-slate-200 whitespace-nowrap">
                                <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200">
                                  {pCount} / {denom}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 border-r border-slate-200 min-w-[150px]">
                                <div className="flex items-center gap-2.5">
                                  <div className="flex-1 h-3 rounded bg-slate-200 overflow-hidden border border-slate-300 p-0.5 relative">
                                    <div
                                      className="h-full rounded-xs bg-gradient-to-r from-orange-400 via-[#FF5E3A] to-[#E04826] transition-all duration-1000 ease-out shadow-xs"
                                      style={{ width: mounted ? `${Math.min(100, rowRate)}%` : '0%' }}
                                    />
                                  </div>
                                  <span className="font-mono font-black text-[11px] text-[#0F172A] w-10 text-right whitespace-nowrap">
                                    {rowRate}%
                                  </span>
                                </div>
                              </td>
                              <td className="py-2.5 px-3 text-center whitespace-nowrap">
                                {denom === 0 ? (
                                  <span className="inline-block px-2.5 py-1 rounded-md bg-slate-100 text-slate-500 font-bold text-[11px] border border-slate-200">
                                    Not Marked
                                  </span>
                                ) : absCount === 0 ? (
                                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#FFF0EB] text-[#FF5E3A] font-black text-[11px] border border-[#FFD5C5] shadow-2xs">
                                    <Check className="w-3 h-3 text-[#FF5E3A]" />
                                    <span>100% Present</span>
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#0F172A] text-white font-black text-[11px] border border-black shadow-2xs">
                                    <span className="w-1.5 h-1.5 rounded-full bg-[#FF5E3A]" />
                                    <span>{absCount} Absent</span>
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                    <tfoot>
                      <tr className="bg-slate-100 border-t-2 border-slate-300 text-xs font-bold text-slate-800 whitespace-nowrap">
                        <td className="py-2 px-2 text-center font-mono text-[10px] font-black bg-slate-200 border-r border-slate-300 text-slate-700">
                          fx
                        </td>
                        <td className="py-2 px-3 font-mono font-black uppercase text-[11px] text-[#0F172A] border-r border-slate-300">
                          Σ TOTAL ({activeSheetRows.length} {activeSheet === 'sheet2' ? 'Classes' : 'Divisions'})
                        </td>
                        <td className="py-2 px-3 text-slate-600 font-medium text-[11px] border-r border-slate-300">
                          Live Campus Count
                        </td>
                        <td className="py-2 px-3 text-center font-mono font-black text-[#0F172A] border-r border-slate-300">
                          {sheetTotals.present} / {sheetTotals.total} Marked
                        </td>
                        <td className="py-2 px-3 font-mono font-black text-[#FF5E3A] border-r border-slate-300">
                          {sheetFooterPct}% Quorum
                        </td>
                        <td className="py-2 px-3 text-center">
                          <span className="px-2 py-0.5 rounded bg-[#FF5E3A] text-white font-black text-[10px]">
                            {sheetFooterPct >= 90 ? 'COMPLIANT' : 'MONITOR'}
                          </span>
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>

                {/* Working Bottom Sheet Tab Strip */}
                <div className="bg-slate-200/90 border-t border-slate-300 px-3 py-1.5 flex items-center justify-between text-[11px] font-medium text-slate-600 select-none overflow-x-auto gap-2">
                  <div className="flex items-center gap-1 shrink-0">
                    {[
                      { id: 'sheet1', label: 'Sheet1: Division Roll Call' },
                      { id: 'sheet2', label: 'Sheet2: Class Breakdown' },
                      { id: 'sheet3', label: 'Sheet3: Monthly Ledger' }
                    ].map((tab) => {
                      const isTabActive = activeSheet === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setActiveSheet(tab.id)}
                          className={`px-3 py-1 rounded-t-md flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
                            isTabActive
                              ? 'bg-white text-[#0F172A] font-bold border-t-2 border-[#FF5E3A] shadow-xs'
                              : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100'
                          }`}
                        >
                          {isTabActive && <span className="w-1.5 h-1.5 rounded-full bg-[#FF5E3A]" />}
                          <span>{tab.label}</span>
                        </button>
                      );
                    })}
                  </div>
                  <div className="hidden sm:flex items-center gap-2 text-slate-500 font-mono text-[10px] whitespace-nowrap">
                    <span>Live Sync</span>
                    <span>&bull;</span>
                    <span>100%</span>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            /* Parent / Student: Privacy-Safe Personal Attendance Matrix Summary */
            <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-[0_2px_12px_-4px_rgba(0,0,0,0.04)] hover:shadow-lg transition-all duration-300 animate-fade-up delay-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4 pb-3 border-b border-slate-200">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-[#0F172A] text-[#FF5E3A] flex items-center justify-center shadow-sm border border-slate-800 shrink-0">
                    <FileSpreadsheet className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-black text-[#0F172A] tracking-tight">
                      {personalData.studentName || 'Student'} &bull; Monthly Attendance Summary
                    </h3>
                    <p className="text-[11px] font-mono text-slate-500 mt-0.5">
                      {personalData.classGrade || 'Academic Record'} &bull; Individual Ledger
                    </p>
                  </div>
                </div>

                <Link
                  to="/attendance"
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-[#0F172A] hover:bg-[#FF5E3A] text-white text-xs font-bold rounded-lg transition-colors shadow-xs self-start sm:self-auto whitespace-nowrap"
                >
                  <span>Open Full Matrix</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </Link>
              </div>

              <div className="border border-slate-300 rounded-xl overflow-hidden shadow-xs bg-white">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#0F172A] text-white border-b-2 border-[#FF5E3A] text-[11px] font-bold uppercase tracking-wider whitespace-nowrap">
                        <th className="py-2.5 px-3 border-r border-slate-800">Month</th>
                        <th className="py-2.5 px-3 text-center border-r border-slate-800">Working</th>
                        <th className="py-2.5 px-3 text-center border-r border-slate-800 text-[#FF5E3A]">Present</th>
                        <th className="py-2.5 px-3 text-center border-r border-slate-800 text-amber-300">Late</th>
                        <th className="py-2.5 px-3 text-center border-r border-slate-800">Absent</th>
                        <th className="py-2.5 px-3 text-center">Rate</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 font-mono">
                      {personalData.monthlyBreakdown.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-8 text-center text-slate-400 font-sans">
                            No monthly attendance rows available yet.
                          </td>
                        </tr>
                      ) : (
                        personalData.monthlyBreakdown.slice(-6).map((m, idx) => (
                          <tr key={m.month || idx} className={idx % 2 === 0 ? 'bg-white' : 'bg-slate-50/70'}>
                            <td className="py-2.5 px-3 font-sans font-bold text-slate-900 border-r border-slate-200 whitespace-nowrap">
                              {m.monthName} {m.year}
                            </td>
                            <td className="py-2.5 px-3 text-center border-r border-slate-200 text-slate-700">{m.workingDays}</td>
                            <td className="py-2.5 px-3 text-center border-r border-slate-200 font-bold text-[#FF5E3A]">{m.presentDays}</td>
                            <td className="py-2.5 px-3 text-center border-r border-slate-200 text-amber-700">{m.lateDays || 0}</td>
                            <td className="py-2.5 px-3 text-center border-r border-slate-200 font-bold text-slate-900">{m.absentDays}</td>
                            <td className="py-2.5 px-3 text-center font-black text-slate-900">{m.percentage}%</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* Academic Workload: Homework & Scheduled Examinations */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 animate-fade-up delay-4">
            <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-[0_2px_12px_-4px_rgba(0,0,0,0.04)] hover:shadow-lg transition-all duration-300 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between mb-3">
                  <h4 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                    <BookOpen className="w-4 h-4 text-[#FF5E3A]" />
                    <span>Active Coursework Tasks</span>
                  </h4>
                  <Link to="/homework" className="text-xs font-bold text-[#FF5E3A] hover:text-[#E04826] group flex items-center gap-1">
                    <span>All</span>
                    <ChevronRight className="w-3.5 h-3.5 group-hover:translate-x-1 transition-transform" />
                  </Link>
                </div>

                <div className="space-y-2.5">
                  {currentHomeworkList.length === 0 ? (
                    <p className="text-xs text-slate-400 py-4 text-center">No coursework currently assigned.</p>
                  ) : (
                    currentHomeworkList.slice(0, 3).map((hw) => (
                      <div
                        key={hw._id}
                        className="p-3 rounded-xl bg-slate-50/70 hover:bg-[#FFF0EB]/40 border border-slate-200/80 hover:border-[#FFD5C5] transition-all duration-200 spring-lift-sm flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <h5 className="font-bold text-xs text-slate-900 truncate">{hw.title}</h5>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            {hw.classGrade} &bull; {hw.subject}
                          </p>
                        </div>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#FFF0EB] text-[#FF5E3A] border border-[#FEEAE1] whitespace-nowrap shrink-0">
                          Due {formatDate(hw.dueDate)}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="pt-3 mt-3 border-t border-slate-100 flex items-center justify-between text-xs">
                <span className="text-slate-500 font-medium">Digital Submissions Queue</span>
                <Link to="/homework" className="font-bold text-[#FF5E3A] hover:text-[#E04826]">
                  Open Queue &rarr;
                </Link>
              </div>
            </div>

            <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-[0_2px_12px_-4px_rgba(0,0,0,0.04)] hover:shadow-lg transition-all duration-300 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between mb-3">
                  <h4 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                    <FileSpreadsheet className="w-4 h-4 text-[#FF5E3A]" />
                    <span>Upcoming Term Assessments</span>
                  </h4>
                  <Link to="/exams" className="text-xs font-bold text-[#FF5E3A] hover:text-[#E04826] group flex items-center gap-1">
                    <span>All</span>
                    <ChevronRight className="w-3.5 h-3.5 group-hover:translate-x-1 transition-transform" />
                  </Link>
                </div>

                <div className="space-y-2.5">
                  {currentExamsList.length === 0 ? (
                    <p className="text-xs text-slate-400 py-4 text-center">No exams scheduled in this period.</p>
                  ) : (
                    currentExamsList.slice(0, 3).map((ex) => (
                      <div
                        key={ex._id}
                        className="p-3 rounded-xl bg-slate-50/70 hover:bg-[#FFF0EB]/40 border border-slate-200/80 hover:border-[#FFD5C5] transition-all duration-200 spring-lift-sm flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <h5 className="font-bold text-xs text-slate-900 truncate">{ex.title || ex.name}</h5>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            {ex.classGrade} &bull; Max Marks: {ex.totalMarks || ex.maxMarks || 100}
                          </p>
                        </div>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#FFF0EB] text-[#FF5E3A] border border-[#FEEAE1] whitespace-nowrap shrink-0">
                          {formatDate(ex.startDate || ex.date)}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="pt-3 mt-3 border-t border-slate-100 flex items-center justify-between text-xs">
                <span className="text-slate-500 font-medium">Timetable Allocation</span>
                <Link to="/exams" className="font-bold text-[#FF5E3A] hover:text-[#E04826]">
                  Inspect Schedule &rarr;
                </Link>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column (4 cols): Schedule, Real Action Queue, and Live Activity */}
        <div className="lg:col-span-4 space-y-6">
          {/* Live Campus Schedule Card */}
          <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-[0_2px_12px_-4px_rgba(0,0,0,0.04)] hover:shadow-lg transition-all duration-300 animate-fade-up delay-3">
            <div className="flex items-center justify-between mb-3">
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-[#FF5E3A]" />
                <span>Today's Academic Schedule</span>
              </h4>
              <span className="text-[10px] font-bold text-[#FF5E3A] bg-[#FFF0EB] px-2 py-0.5 rounded-full border border-[#FEEAE1]">
                {new Date().toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}
              </span>
            </div>

            <div className="p-3.5 rounded-xl bg-gradient-to-br from-[#0F172A] via-[#1E293B] to-[#0F172A] text-white mb-3 shadow-sm relative overflow-hidden spring-lift-sm border border-slate-800">
              <div className="flex items-center justify-between mb-1.5 gap-2">
                <span className="text-[10px] font-bold text-orange-300 uppercase tracking-wider truncate">
                  {scheduleState.activeSlot.label}
                </span>
                <span className="inline-flex items-center gap-1.5 text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-white/15 text-white border border-white/20 shrink-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#FF5E3A] animate-pulse" />
                  {scheduleState.statusLabel}
                </span>
              </div>
              <h5 className="text-sm font-black text-white">{scheduleState.activeSlot.title}</h5>
              <p className="text-xs text-slate-300 mt-0.5 font-medium">{scheduleState.activeSlot.room}</p>
            </div>

            <div className="space-y-2 text-xs">
              {scheduleState.remainingSlots.map((slot, i) => (
                <div
                  key={slot.label}
                  className={`flex items-center justify-between gap-2 text-slate-600 py-1.5 ${
                    i < scheduleState.remainingSlots.length - 1 ? 'border-b border-slate-100' : ''
                  } hover:text-[#FF5E3A] transition-colors`}
                >
                  <span className="whitespace-nowrap text-[11px]">{slot.label}</span>
                  <span className="font-bold text-slate-800 truncate text-right">{slot.title}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Real Action Queue */}
          <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-[0_2px_12px_-4px_rgba(0,0,0,0.04)] hover:shadow-lg transition-all duration-300 animate-fade-up delay-4">
            <div className="flex items-center justify-between mb-3">
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 text-[#FF5E3A] animate-pulse" />
                <span>Action Queue ({actionQueue.length})</span>
              </h4>
              <span className="text-[10px] font-bold text-amber-800 bg-amber-50 px-2 py-0.5 rounded-full border border-amber-200">
                {actionQueue.length > 0 ? 'Priority' : 'Clear'}
              </span>
            </div>

            <div className="space-y-2.5">
              {actionQueue.length === 0 ? (
                <p className="text-xs text-slate-400 py-4 text-center">All caught up! No pending actions.</p>
              ) : (
                actionQueue.map((t) => (
                  <div
                    key={t.id}
                    className="p-3 rounded-xl bg-slate-50/70 border border-slate-200/80 hover:border-[#FFD5C5] transition-all duration-200 spring-lift-sm group"
                  >
                    <div className="space-y-0.5">
                      <span className="text-[10px] font-black uppercase tracking-wider text-[#FF5E3A]">{t.tag}</span>
                      <h5 className="text-xs font-bold text-slate-900">{t.title}</h5>
                      <p className="text-[11px] text-slate-600 leading-snug">{t.desc}</p>
                    </div>
                    <div className="mt-2.5 pt-2 border-t border-slate-200/60 flex justify-end">
                      <Link
                        to={t.link}
                        className="text-[11px] font-extrabold text-[#FF5E3A] hover:text-[#E04826] flex items-center gap-1 group-hover:translate-x-1 transition-transform"
                      >
                        <span>{t.action}</span>
                        <ArrowRight className="w-3 h-3" />
                      </Link>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Live Operational Feed */}
          <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-[0_2px_12px_-4px_rgba(0,0,0,0.04)] hover:shadow-lg transition-all duration-300 animate-fade-up delay-5">
            <div className="flex items-center justify-between mb-3">
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5 text-[#FF5E3A]" />
                <span>{isStaff ? 'Live Campus Activity' : 'Recent Updates'}</span>
              </h4>
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#FF5E3A] opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-[#FF5E3A]" />
              </span>
            </div>

            <div className="space-y-3">
              {activityStream.length === 0 ? (
                <p className="text-xs text-slate-400 py-4 text-center">No recent activity recorded.</p>
              ) : (
                activityStream.map((act) => {
                  const IconComponent = act.icon;
                  return (
                    <div key={act.id} className="flex items-start gap-2.5 text-xs group hover:bg-[#FFF0EB]/30 p-1.5 rounded-xl transition-colors">
                      <div className={`w-7 h-7 rounded-lg ${act.color} flex items-center justify-center shrink-0 border mt-0.5 group-hover:scale-110 transition-transform`}>
                        <IconComponent className="w-3.5 h-3.5" />
                      </div>
                      <div className="flex-1 min-w-0 space-y-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <h5 className="font-bold text-slate-800 text-[11px] group-hover:text-[#FF5E3A] transition-colors truncate">
                            {act.title}
                          </h5>
                          <span className="text-[10px] text-slate-400 font-medium whitespace-nowrap shrink-0">{act.time}</span>
                        </div>
                        <p className="text-[11px] text-slate-500 font-medium line-clamp-2">{act.desc}</p>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {isAdminRole && (
              <div className="pt-3 mt-3 border-t border-slate-100 text-center">
                <Link to="/communications" className="text-xs font-bold text-[#FF5E3A] hover:text-[#E04826] group inline-flex items-center gap-1">
                  <span>View Audit &amp; Delivery Logs</span>
                  <ChevronRight className="w-3.5 h-3.5 group-hover:translate-x-1 transition-transform" />
                </Link>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ======================================================== */}
      {/* 5. PARENT / FATHER LIVE CHILD ALERTS (ONLY FOR PARENT)   */}
      {/* ======================================================== */}
      {isParent && (
        <div className="bg-white rounded-2xl p-6 border border-[#FFD5C5] shadow-[0_2px_12px_-4px_rgba(255,94,58,0.08)] animate-fade-up delay-5">
          <div className="flex items-center justify-between gap-3 mb-4">
            <div>
              <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                <Bell className="w-4 h-4 text-[#FF5E3A] animate-pulse" />
                <span>Parent Live Alerts &amp; School Updates</span>
              </h3>
              <p className="text-xs text-slate-500">
                Real-time alerts for school arrival (Present), school exit (Check-Out), upcoming exams, results, and fee due dates
              </p>
            </div>
            <Link to="/notices" className="text-xs font-bold text-[#FF5E3A] hover:text-[#E04826] flex items-center gap-1 whitespace-nowrap">
              <span>All Alerts</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          {parentAlerts.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-400 bg-slate-50 rounded-xl border border-dashed border-slate-200">
              No child arrival, exit, exam, result, or fee alerts recorded yet.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {parentAlerts.slice(0, 6).map((alert) => {
                const catMap = {
                  arrival_present: { label: 'Reached School', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
                  school_exit: { label: 'School Exit', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
                  exam_notice: { label: 'Exam Notice', cls: 'bg-purple-50 text-purple-700 border-purple-200' },
                  result_notice: { label: 'Result Out', cls: 'bg-[#FFF0EB] text-[#FF5E3A] border-[#FEEAE1]' },
                  fee_due_notice: { label: 'Fee Due', cls: 'bg-amber-50 text-amber-700 border-amber-200' }
                };
                const badge = catMap[alert.category] || { label: 'Alert', cls: 'bg-[#FFF0EB] text-[#FF5E3A] border-[#FEEAE1]' };
                return (
                  <div
                    key={alert._id}
                    className={`p-4 rounded-xl border transition flex flex-col justify-between gap-2 ${
                      alert.isRead ? 'bg-slate-50/70 border-slate-200' : 'bg-[#FFF6F2] border-[#FFD5C5]'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${badge.cls}`}>
                          {badge.label}
                        </span>
                        <span className="text-[10px] text-slate-400 font-medium">
                          {formatDate(alert.createdAt)}
                        </span>
                      </div>
                      <h4 className="text-xs font-extrabold text-slate-900 line-clamp-1">{alert.title}</h4>
                      <p className="text-[11px] text-slate-600 mt-1 line-clamp-2 leading-relaxed">{alert.message}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ======================================================== */}
      {/* 5. CAMPUS CIRCULARS & NOTICES                            */}
      {/* ======================================================== */}
      <div className="bg-white rounded-2xl p-6 border border-slate-200/80 shadow-[0_2px_12px_-4px_rgba(0,0,0,0.04)] hover:shadow-lg transition-all duration-300 animate-fade-up delay-5">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
              <Bell className="w-4 h-4 text-[#FF5E3A] animate-pulse" />
              <span>Institutional Circulars &amp; Community Notices</span>
            </h3>
            <p className="text-xs text-slate-500">Official directives and administrative bulletins</p>
          </div>
          <Link to="/notices" className="text-xs font-bold text-[#FF5E3A] hover:text-[#E04826] flex items-center gap-1 group whitespace-nowrap">
            <span>All Circulars</span>
            <ChevronRight className="w-3.5 h-3.5 group-hover:translate-x-1 transition-transform" />
          </Link>
        </div>

        {currentNoticesList.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-400 bg-slate-50 rounded-xl border border-dashed border-slate-200">
            No institutional circulars published at the moment.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {currentNoticesList.slice(0, 3).map((n) => (
              <div
                key={n._id}
                className="p-4 rounded-xl bg-slate-50/60 hover:bg-[#FFF0EB]/30 border border-slate-200/80 hover:border-[#FFD5C5] transition-all duration-200 flex flex-col justify-between shadow-2xs spring-lift-sm group"
              >
                <div>
                  <span className="px-2.5 py-0.5 text-[10px] font-extrabold uppercase rounded-full bg-[#FF5E3A] text-white shadow-2xs group-hover:bg-[#E04826] transition-colors">
                    {n.type}
                  </span>
                  <h4 className="text-sm font-bold text-slate-900 mt-2 line-clamp-1 group-hover:text-[#FF5E3A] transition-colors">
                    {n.title}
                  </h4>
                  <p className="text-xs text-slate-600 mt-1 line-clamp-2 leading-relaxed">{n.description}</p>
                </div>
                <div className="mt-4 pt-3 border-t border-slate-200/60 text-[11px] text-slate-400 flex items-center justify-between">
                  <span>{formatDate(n.createdAt)}</span>
                  <Link to="/notices" className="font-bold text-[#FF5E3A] hover:text-[#E04826] group-hover:translate-x-0.5 transition-transform">
                    Read Circular &rarr;
                  </Link>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export default Dashboard;
