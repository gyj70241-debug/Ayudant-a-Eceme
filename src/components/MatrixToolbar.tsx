import { Download, Eye, Lock, Printer } from 'lucide-react';

export type StatusFilter = 'TODOS' | 'PENDIENTE' | 'CUMPLIDOS' | 'NO CUMPLIÓ';

interface MatrixToolbarProps {
  availableSections: string[];
  sectionFilter: string;
  lockedSection: string | null;
  onSectionFilterChange: (section: string) => void;
  statusFilter: StatusFilter;
  onStatusFilterChange: (status: StatusFilter) => void;
  filteredCount: number;
  totalCount: number;
  isPrintPreview: boolean;
  onTogglePrintPreview: () => void;
  onPrint: () => void;
  onExportCsv: () => void;
}

export function MatrixToolbar({
  availableSections,
  sectionFilter,
  lockedSection,
  onSectionFilterChange,
  statusFilter,
  onStatusFilterChange,
  filteredCount,
  totalCount,
  isPrintPreview,
  onTogglePrintPreview,
  onPrint,
  onExportCsv,
}: MatrixToolbarProps) {
  return (
    <div
      className={`no-print uppercase p-4 space-y-3 ${
        isPrintPreview
          ? 'bg-white border border-[#1F2937] text-[#111827]'
          : 'panel-relief text-[#0F172A]'
      }`}
    >
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        {/* Filtros por Sección Responsable */}
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`text-xs font-extrabold uppercase tracking-wider mr-1.5 whitespace-nowrap ${
              isPrintPreview ? 'text-[#111827]' : 'text-[#0369A1] text-relief-neon-cyan'
            }`}
          >
            SECCIÓN RESP.:
          </span>

          {lockedSection ? (
            <span className="btn-relief-cyan text-relief-dark inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-extrabold uppercase tracking-wide whitespace-nowrap shrink-0">
              <Lock className="w-3.5 h-3.5" aria-hidden="true" />
              {lockedSection} (SECCIÓN VINCULADA + CIRCULARES)
            </span>
          ) : (
            <>
              <button
                type="button"
                onClick={() => onSectionFilterChange('TODAS')}
                className={`px-3 py-1.5 text-xs font-extrabold uppercase tracking-wide transition-all whitespace-nowrap shrink-0 cursor-pointer active:translate-y-0.5 ${
                  sectionFilter === 'TODAS'
                    ? 'btn-relief-cyan text-relief-dark'
                    : isPrintPreview
                      ? 'bg-white text-[#111827] border border-[#6B7280]'
                      : 'btn-relief-slate text-[#0F172A] text-relief-light'
                }`}
              >
                TODAS
              </button>
              {availableSections.map((section) => (
                <button
                  key={section}
                  type="button"
                  onClick={() => onSectionFilterChange(section)}
                  className={`px-3 py-1.5 text-xs font-extrabold uppercase tracking-wide transition-all whitespace-nowrap shrink-0 cursor-pointer active:translate-y-0.5 ${
                    sectionFilter === section
                      ? 'btn-relief-cyan text-relief-dark'
                      : isPrintPreview
                        ? 'bg-white text-[#111827] border border-[#6B7280]'
                        : 'btn-relief-slate text-[#0F172A] text-relief-light'
                  }`}
                >
                  {section}
                </button>
              ))}
            </>
          )}
        </div>

        {/* Filtros por Estado */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <span
            className={`text-xs font-extrabold uppercase tracking-wider mr-1.5 whitespace-nowrap ${
              isPrintPreview ? 'text-[#111827]' : 'text-[#15803D] text-relief-neon-lime'
            }`}
          >
            ESTADO:
          </span>
          {(['TODOS', 'PENDIENTE', 'CUMPLIDOS', 'NO CUMPLIÓ'] as const).map((status) => (
            <button
              key={status}
              type="button"
              onClick={() => onStatusFilterChange(status)}
              className={`px-3 py-1.5 text-xs font-extrabold uppercase tracking-wide transition-all whitespace-nowrap shrink-0 cursor-pointer active:translate-y-0.5 ${
                statusFilter === status
                  ? status === 'PENDIENTE'
                    ? 'btn-relief-amber text-relief-dark'
                    : status === 'NO CUMPLIÓ'
                      ? 'bg-[#E11D48] text-white border border-[#9F1239] shadow-sm'
                      : 'btn-relief-lime text-relief-dark'
                  : isPrintPreview
                    ? 'bg-white text-[#111827] border border-[#6B7280]'
                    : 'btn-relief-slate text-[#0F172A] text-relief-light'
              }`}
            >
              {status}
            </button>
          ))}
        </div>
      </div>

      {/* Barra inferior: conteo unboxed + acciones de parte diario */}
      <div
        className={`pt-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-t ${
          isPrintPreview ? 'border-[#D1D5DB]' : 'border-[#CBD5E1]'
        }`}
      >
        <p
          className={`text-xs font-bold uppercase tracking-wide tabular-nums ${
            isPrintPreview ? 'text-[#374151]' : 'text-[#334155] text-relief-light'
          }`}
        >
          MOSTRANDO{' '}
          <span
            className={
              isPrintPreview
                ? 'font-extrabold text-[#111827]'
                : 'font-extrabold text-[#0369A1] text-relief-neon-cyan'
            }
          >
            {filteredCount}
          </span>{' '}
          DE{' '}
          <span
            className={
              isPrintPreview
                ? 'font-extrabold text-[#111827]'
                : 'font-extrabold text-[#15803D] text-relief-neon-lime'
            }
          >
            {totalCount}
          </span>{' '}
          REQUERIMIENTOS
          {sectionFilter !== 'TODAS' ? ` · SECCIÓN: ${sectionFilter}` : ''}
          {statusFilter !== 'TODOS' ? ` · ESTADO: ${statusFilter}` : ''}
        </p>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onTogglePrintPreview}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-extrabold uppercase tracking-wider transition-all whitespace-nowrap shrink-0 cursor-pointer active:translate-y-0.5 ${
              isPrintPreview
                ? 'btn-relief-amber text-relief-dark'
                : 'btn-relief-slate text-[#0F172A] text-relief-light'
            }`}
          >
            <Eye className="w-3.5 h-3.5" aria-hidden="true" />
            {isPrintPreview ? 'VOLVER A EDICIÓN' : 'VISTA PARTE DIARIO'}
          </button>

          <button
            type="button"
            onClick={onPrint}
            className="btn-relief-cyan text-relief-dark inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-extrabold uppercase tracking-wider transition-all whitespace-nowrap shrink-0 cursor-pointer active:translate-y-0.5"
          >
            <Printer className="w-3.5 h-3.5" aria-hidden="true" />
            IMPRIMIR REPORTE
          </button>

          <button
            type="button"
            onClick={onExportCsv}
            disabled={filteredCount === 0}
            className="btn-relief-lime text-relief-dark inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-extrabold uppercase tracking-wider disabled:opacity-45 disabled:cursor-not-allowed transition-all whitespace-nowrap shrink-0 cursor-pointer active:translate-y-0.5"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            EXPORTAR CSV
          </button>
        </div>
      </div>
    </div>
  );
}
