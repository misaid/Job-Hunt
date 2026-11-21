import { Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { downloadCsv, toCsv, type CsvCell } from '@/lib/csv';

export interface ExportCsvButtonProps {
  filename: string;
  headers: string[];
  rows: CsvCell[][];
}

/** Exports exactly the rows currently on screen — filtered, not the full table. */
export function ExportCsvButton({ filename, headers, rows }: ExportCsvButtonProps) {
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="h-8 gap-1.5 px-2.5 text-xs pointer-coarse:h-10"
      data-export-csv
      data-export-filename={filename}
      onClick={() => downloadCsv(filename, toCsv(headers, rows))}
    >
      <Download className="h-3.5 w-3.5" aria-hidden="true" />
      Export CSV
    </Button>
  );
}
