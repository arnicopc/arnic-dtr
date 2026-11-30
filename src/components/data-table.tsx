"use client";

import { useMemo, useState } from "react";
import {
  columnFilteringFeature,
  createFilteredRowModel,
  createPaginatedRowModel,
  createSortedRowModel,
  filterFns,
  globalFilteringFeature,
  rowPaginationFeature,
  rowSortingFeature,
  sortFns,
  tableFeatures,
  useTable,
  type ColumnDef,
  type SortingState,
  type PaginationState,
  type RowData,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EmptyState } from "@/components/states";
import { cn } from "@/lib/utils";

const features = tableFeatures({
  columnFilteringFeature,
  globalFilteringFeature,
  rowSortingFeature,
  rowPaginationFeature,
  filteredRowModel: createFilteredRowModel(),
  sortedRowModel: createSortedRowModel(),
  paginatedRowModel: createPaginatedRowModel(),
  filterFns,
  sortFns,
});

export type DataColumn<T> = {
  id: string;
  header: string;
  cell: (row: T) => React.ReactNode;
  /** Value used for sorting; omit to make the column unsortable. */
  sortValue?: (row: T) => string | number | Date | null | undefined;
  /** Text matched by the search box. */
  searchText?: (row: T) => string;
  className?: string;
  /** Hide this column's label in the stacked mobile card (e.g. for action buttons). */
  hideLabelOnCard?: boolean;
};

/**
 * Back-office list: sort, search, paginate, and an optional row click for a detail panel.
 * Below the md breakpoint each row becomes a stacked card with the same information and actions.
 */
export function DataTable<T extends RowData>({
  data,
  columns,
  getRowId,
  onRowClick,
  searchPlaceholder = "Search",
  emptyTitle = "Nothing here",
  emptyDescription,
  pageSize = 20,
  toolbar,
  initialSort,
}: {
  data: T[];
  columns: DataColumn<T>[];
  getRowId: (row: T) => string;
  onRowClick?: (row: T) => void;
  searchPlaceholder?: string;
  emptyTitle?: string;
  emptyDescription?: React.ReactNode;
  pageSize?: number;
  toolbar?: React.ReactNode;
  initialSort?: { id: string; desc: boolean };
}) {
  const [sorting, setSorting] = useState<SortingState>(initialSort ? [initialSort] : []);
  const [globalFilter, setGlobalFilter] = useState("");
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize });
  const searchable = columns.some((c) => c.searchText);

  const tableColumns = useMemo<ColumnDef<typeof features, T>[]>(
    () =>
      columns.map((c) => ({
        id: c.id,
        header: c.header,
        accessorFn: (row: T) => {
          const v = c.sortValue?.(row);
          return v instanceof Date ? v.getTime() : (v ?? "");
        },
        enableSorting: !!c.sortValue,
        enableGlobalFilter: !!c.searchText,
        sortFn: "basic",
      })),
    [columns],
  );

  const table = useTable<typeof features, T>({
    features,
    columns: tableColumns,
    data,
    getRowId: (row) => getRowId(row),
    state: { sorting, globalFilter, pagination },
    onSortingChange: setSorting,
    onGlobalFilterChange: setGlobalFilter,
    onPaginationChange: setPagination,
    globalFilterFn: (row, _columnId, filter: string) => {
      const q = String(filter).toLowerCase();
      return columns.some((c) => c.searchText?.(row.original).toLowerCase().includes(q));
    },
  });

  const rows = table.getRowModel().rows;
  const byId = new Map(columns.map((c) => [c.id, c]));
  const filteredCount = table.getFilteredRowModel().rows.length;

  return (
    <div className="grid gap-3">
      {(searchable || toolbar) && (
        <div className="flex flex-wrap items-center gap-2">
          {searchable && (
            <div className="relative w-full sm:w-72">
              <Search
                aria-hidden
                className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                type="search"
                value={globalFilter}
                onChange={(e) => {
                  setGlobalFilter(e.target.value);
                  setPagination((p) => ({ ...p, pageIndex: 0 }));
                }}
                placeholder={searchPlaceholder}
                aria-label={searchPlaceholder}
                className="pl-8"
              />
            </div>
          )}
          {toolbar}
          <p className="ml-auto text-sm text-muted-foreground" aria-live="polite">
            {filteredCount} {filteredCount === 1 ? "result" : "results"}
          </p>
        </div>
      )}

      {rows.length === 0 ? (
        <EmptyState title={emptyTitle} description={emptyDescription} />
      ) : (
        <>
          <div className="hidden overflow-hidden rounded-xl border bg-card md:block">
            <Table>
              <TableHeader>
                {table.getHeaderGroups().map((hg) => (
                  <TableRow key={hg.id}>
                    {hg.headers.map((header) => {
                      const col = byId.get(header.column.id)!;
                      const sorted = header.column.getIsSorted();
                      return (
                        <TableHead
                          key={header.id}
                          className={col.className}
                          aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : undefined}
                        >
                          {header.column.getCanSort() ? (
                            <button
                              type="button"
                              onClick={header.column.getToggleSortingHandler()}
                              className="-ml-1 inline-flex items-center gap-1 rounded px-1 py-0.5 hover:bg-muted"
                            >
                              {col.header}
                              {sorted === "asc" ? (
                                <ArrowUp aria-hidden className="size-3.5" />
                              ) : sorted === "desc" ? (
                                <ArrowDown aria-hidden className="size-3.5" />
                              ) : (
                                <ArrowUpDown aria-hidden className="size-3.5 opacity-40" />
                              )}
                            </button>
                          ) : (
                            col.header
                          )}
                        </TableHead>
                      );
                    })}
                    {onRowClick && (
                      <TableHead className="w-0">
                        <span className="sr-only">Details</span>
                      </TableHead>
                    )}
                  </TableRow>
                ))}
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow
                    key={row.id}
                    onClick={onRowClick ? () => onRowClick(row.original) : undefined}
                    className={cn(onRowClick && "cursor-pointer")}
                  >
                    {columns.map((c) => (
                      <TableCell key={c.id} className={cn("align-middle", c.className)}>
                        {c.cell(row.original)}
                      </TableCell>
                    ))}
                    {onRowClick && (
                      <TableCell className="w-0 text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={(e) => {
                            e.stopPropagation();
                            onRowClick(row.original);
                          }}
                        >
                          Open details
                        </Button>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          <ul className="grid gap-2 md:hidden">
            {rows.map((row) => (
              <li key={row.id} className="rounded-xl border bg-card p-3">
                <dl className="grid gap-1.5">
                  {columns.map((c) => (
                    <div key={c.id} className="flex items-start justify-between gap-3 text-sm">
                      {!c.hideLabelOnCard && <dt className="shrink-0 text-muted-foreground">{c.header}</dt>}
                      <dd className={cn("min-w-0 text-right", c.hideLabelOnCard && "w-full text-left")}>
                        {c.cell(row.original)}
                      </dd>
                    </div>
                  ))}
                </dl>
                {onRowClick && (
                  <Button variant="outline" size="sm" className="mt-3 w-full" onClick={() => onRowClick(row.original)}>
                    Open details
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}

      {table.getPageCount() > 1 && (
        <nav aria-label="Pagination" className="flex items-center justify-end gap-2">
          <span className="text-sm text-muted-foreground">
            Page {pagination.pageIndex + 1} of {table.getPageCount()}
          </span>
          <Button
            variant="outline"
            size="icon"
            onClick={() => table.previousPage()}
            disabled={!table.getCanPreviousPage()}
            aria-label="Previous page"
          >
            <ChevronLeft />
          </Button>
          <Button
            variant="outline"
            size="icon"
            onClick={() => table.nextPage()}
            disabled={!table.getCanNextPage()}
            aria-label="Next page"
          >
            <ChevronRight />
          </Button>
        </nav>
      )}
    </div>
  );
}
