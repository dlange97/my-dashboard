import React from "react";
import { MQ, useMediaQuery } from "../../hooks/useMediaQuery";
import Menu from "./Menu";
import IconButton from "./IconButton";
import "./DataList.css";

/**
 * Table on ≥768 px, list of cards below. Row actions live in a "⋯" menu
 * whose name includes the object ("Actions for Jan Kowalski").
 *
 * columns: [{ key, header, render?(row), primary? }]
 * rowActions?(row) → Menu items; actionsLabel(row) → string.
 * sort: { key, direction: "ascending" | "descending" } + onSort(key).
 */
export default function DataList({
  columns,
  rows,
  rowKey = (row) => row.id,
  rowActions,
  actionsLabel = () => "Actions",
  caption,
  sort,
  onSort,
  forceLayout,
}) {
  const wide = useMediaQuery(MQ.md);
  const layout = forceLayout ?? (wide ? "table" : "list");
  const cell = (column, row) => (column.render ? column.render(row) : row[column.key]);

  const actions = (row) =>
    rowActions ? (
      <Menu
        items={rowActions(row)}
        label={actionsLabel(row)}
        trigger={({ ref, props }) => (
          <IconButton ref={ref} icon="more" label={actionsLabel(row)} variant="ghost" {...props} />
        )}
      />
    ) : null;

  if (layout === "list") {
    return (
      <ul className="data-list" aria-label={caption}>
        {rows.map((row) => (
          <li key={rowKey(row)} className="data-list__card">
            <div className="data-list__fields">
              {columns.map((column) =>
                column.primary ? (
                  <div key={column.key} className="data-list__primary">
                    {cell(column, row)}
                  </div>
                ) : (
                  <dl key={column.key} className="data-list__field">
                    <dt>{column.header}</dt>
                    <dd>{cell(column, row)}</dd>
                  </dl>
                ),
              )}
            </div>
            {actions(row)}
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div className="data-table-wrap">
      <table className="data-table">
        {caption && <caption className="visually-hidden">{caption}</caption>}
        <thead>
          <tr>
            {columns.map((column) => {
              const sorted = sort?.key === column.key ? sort.direction : undefined;
              return (
                <th key={column.key} scope="col" aria-sort={column.sortable ? (sorted ?? "none") : undefined}>
                  {column.sortable && onSort ? (
                    <button type="button" className="data-table__sort" onClick={() => onSort(column.key)}>
                      {column.header}
                      <span aria-hidden="true">{sorted === "ascending" ? " ▲" : sorted === "descending" ? " ▼" : ""}</span>
                    </button>
                  ) : (
                    column.header
                  )}
                </th>
              );
            })}
            {rowActions && (
              <th scope="col">
                <span className="visually-hidden">Actions</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={rowKey(row)}>
              {columns.map((column) => (
                <td key={column.key}>{cell(column, row)}</td>
              ))}
              {rowActions && <td className="data-table__actions">{actions(row)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
