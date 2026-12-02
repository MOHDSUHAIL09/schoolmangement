import React, { useState, useEffect } from 'react';
import { Search, Download, ChevronLeft, ChevronRight } from 'lucide-react';
import { exportToExcel } from '../utils/exportExcel.js';
import { EmptyState } from './EmptyState.jsx';
import { SECURITY_PATTERNS, sanitizeInputText } from '../utils/securityPatterns.js';

export const DataTable = ({
  columns,
  data = [],
  searchable = true,
  searchPlaceholder = 'Search records...',
  filterComponent,
  exportFileName = 'Export',
  exportFormatter,
  actionComponent,
  pageSize = 10
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [sortConfig, setSortConfig] = useState({ key: null, direction: 'asc' });

  // Filter by search
  const filteredData = React.useMemo(() => {
    if (!searchTerm.trim()) return data;
    const term = searchTerm.toLowerCase();

    const matchesValue = (val) => {
      if (typeof val === 'string' || typeof val === 'number') {
        return String(val).toLowerCase().includes(term);
      }
      if (Array.isArray(val)) {
        return val.some(matchesValue);
      }
      if (typeof val === 'object' && val !== null) {
        return Object.values(val).some(matchesValue);
      }
      return false;
    };

    return data.filter((item) => Object.values(item).some(matchesValue));
  }, [data, searchTerm]);

  // Natural numeric-aware sort (e.g., Class 2 before Class 12)
  const sortedData = React.useMemo(() => {
    if (!sortConfig.key) return filteredData;
    const dir = sortConfig.direction === 'asc' ? 1 : -1;
    return [...filteredData].sort((a, b) => {
      const aVal = a[sortConfig.key];
      const bVal = b[sortConfig.key];
      if (aVal == null && bVal == null) return 0;
      if (aVal == null) return dir;
      if (bVal == null) return -dir;
      if (typeof aVal === 'number' && typeof bVal === 'number') {
        return (aVal - bVal) * dir;
      }
      return String(aVal).localeCompare(String(bVal), undefined, { numeric: true, sensitivity: 'base' }) * dir;
    });
  }, [filteredData, sortConfig]);

  // Pagination & clamp when filtered list shrinks
  const totalPages = Math.ceil(sortedData.length / pageSize) || 1;
  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(1);
    }
  }, [totalPages, currentPage]);

  const paginatedData = React.useMemo(() => {
    const safePage = Math.min(currentPage, totalPages);
    const start = (safePage - 1) * pageSize;
    return sortedData.slice(start, start + pageSize);
  }, [sortedData, currentPage, pageSize, totalPages]);

  const handleSort = (key) => {
    let direction = 'asc';
    if (sortConfig.key === key && sortConfig.direction === 'asc') {
      direction = 'desc';
    }
    setSortConfig({ key, direction });
  };

  const handleExport = () => {
    const exportable = exportFormatter
      ? exportFormatter(sortedData)
      : sortedData.map((row) => {
          const flat = {};
          columns.forEach((col) => {
            if (col.accessor) {
              flat[col.header] =
                typeof row[col.accessor] === 'object' && row[col.accessor] !== null
                  ? row[col.accessor].name || JSON.stringify(row[col.accessor])
                  : row[col.accessor] ?? '';
            }
          });
          return flat;
        });
    exportToExcel(exportable, exportFileName);
  };

  const safePage = Math.min(currentPage, totalPages);

  return (
    <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
      {/* Top Controls Bar */}
      <div className="p-4 sm:p-5 flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between border-b border-slate-200 bg-slate-50/80">
        <div className="flex flex-1 flex-col sm:flex-row gap-3 items-stretch sm:items-center flex-wrap">
          {searchable && (
            <div className="relative w-full sm:w-80 md:w-96">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                pattern={SECURITY_PATTERNS.search.pattern}
                title={SECURITY_PATTERNS.search.title}
                maxLength={100}
                onChange={(e) => {
                  setSearchTerm(sanitizeInputText(e.target.value));
                  setCurrentPage(1);
                }}
                placeholder={searchPlaceholder}
                className="w-full pl-9 pr-4 py-2 bg-white border border-slate-200 rounded-xl text-sm text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-[#FF5E3A]/20 focus:border-[#FF5E3A] shadow-xs"
              />
            </div>
          )}
          {filterComponent}
        </div>

        <div className="flex items-center gap-2 self-end lg:self-auto shrink-0">
          {actionComponent}
          <button
            type="button"
            onClick={handleExport}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white hover:bg-[#FFF0EB] text-xs font-bold text-slate-700 hover:text-[#FF5E3A] border border-slate-200 hover:border-[#FFD5C5] shadow-xs transition duration-150 whitespace-nowrap cursor-pointer"
            title="Export data to Excel spreadsheet"
          >
            <Download className="w-3.5 h-3.5 text-[#FF5E3A]" />
            <span>Export Excel</span>
          </button>
        </div>
      </div>

      {/* Table Container */}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm text-slate-700">
          <thead className="bg-slate-100/80 text-xs font-bold uppercase tracking-wider text-slate-600 border-b border-slate-200">
            <tr>
              {columns.map((col, idx) => (
                <th
                  key={idx}
                  onClick={() => col.sortable && col.accessor && handleSort(col.accessor)}
                  className={`px-3 py-3 font-bold whitespace-nowrap ${
                    col.sortable ? 'cursor-pointer hover:text-slate-900 select-none' : ''
                  }`}
                >
                  <div className="flex items-center gap-1.5">
                    {col.header}
                    {col.sortable && sortConfig.key === col.accessor && (
                      <span className="text-[#FF5E3A] text-[10px]">
                        {sortConfig.direction === 'asc' ? '▲' : '▼'}
                      </span>
                    )}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {paginatedData.length > 0 ? (
              paginatedData.map((row, rowIdx) => (
                <tr key={row._id || rowIdx} className="hover:bg-[#FFF0EB]/30 transition duration-150">
                  {columns.map((col, colIdx) => (
                    <td key={colIdx} className="px-3 py-3 whitespace-nowrap">
                      {col.render ? col.render(row) : row[col.accessor]}
                    </td>
                  ))}
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={columns.length} className="p-0">
                  <EmptyState title="No matching entries" description="Try adjusting your search filters or add a new record." />
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Footer / Pagination Bar */}
      {sortedData.length > 0 && (
        <div className="flex items-center justify-between px-5 py-3.5 border-t border-slate-200 bg-slate-50/80 text-xs text-slate-600">
          <div>
            Showing <span className="font-bold text-slate-900">{(safePage - 1) * pageSize + 1}</span> to{' '}
            <span className="font-bold text-slate-900">{Math.min(safePage * pageSize, sortedData.length)}</span> of{' '}
            <span className="font-bold text-slate-900">{sortedData.length}</span> results
          </div>

          {totalPages > 1 && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                disabled={safePage === 1}
                className="p-1.5 rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed shadow-xs cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="px-3 py-1 font-bold text-slate-900">
                {safePage} / {totalPages}
              </span>
              <button
                type="button"
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                disabled={safePage === totalPages}
                className="p-1.5 rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed shadow-xs cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
