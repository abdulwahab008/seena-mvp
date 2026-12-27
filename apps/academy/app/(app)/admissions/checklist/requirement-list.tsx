import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
export type RequirementRow = {
  id: string;
  doc_type: string;
  min_class_ordinal: number;
  max_class_ordinal: number;
  is_mandatory: boolean;
  min_count: number;
};

export function RequirementList({ requirements, classLabel }: { requirements: RequirementRow[]; classLabel: (ordinal: number) => string }) {
  if (requirements.length === 0) {
    return <p className="text-sm text-muted-foreground">No document requirements configured yet.</p>;
  }

  return (
    <div className="rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Document</TableHead>
            <TableHead>Class range</TableHead>
            <TableHead>Required</TableHead>
            <TableHead>Count</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {requirements.map((r) => (
            <TableRow key={r.id} data-testid={`requirement-row-${r.doc_type}`} className="last:border-0">
              <TableCell>{r.doc_type.replace(/_/g, ' ')}</TableCell>
              <TableCell>
                {classLabel(r.min_class_ordinal)} – {classLabel(r.max_class_ordinal)}
              </TableCell>
              <TableCell className="text-muted-foreground">{r.is_mandatory ? 'Mandatory' : 'Optional'}</TableCell>
              <TableCell className="text-muted-foreground">{r.min_count}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
