import React, { useState, useEffect } from "react";
import { StaffMember } from "../types";
import { Pagination } from "../../../components/common/Pagination";

interface UserTableProps {
  users: StaffMember[];
  searchTerm?: string;
  onEdit: (staff: StaffMember) => void;
  onDelete: (staff: StaffMember) => void;
}

export const UserTable: React.FC<UserTableProps> = ({
  users,
  searchTerm,
  onEdit,
  onDelete,
}) => {
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm]);

  const totalItems = users.length;
  const totalPages = Math.ceil(totalItems / pageSize) || 1;

  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(Math.max(1, totalPages));
    }
  }, [currentPage, totalPages]);

  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const startIndex = (safePage - 1) * pageSize;
  const paginatedStaffs = users.slice(startIndex, startIndex + pageSize);

  const handlePageSizeChange = (newSize: number) => {
    setPageSize(newSize);
    setCurrentPage(1);
  };

  return (
    <>
      <div className="table-responsive">
        <table className="product-table">
          <thead>
            <tr>
              <th style={{ width: "60px" }}>ID</th>
              <th>NAME</th>
              <th>PHONE NO</th>
              <th>ADDRESS</th>
              <th style={{ textAlign: "right" }}>SALARY (₹)</th>
              <th style={{ width: "170px", textAlign: "center" }}>ACTIONS</th>
            </tr>
          </thead>
          <tbody>
            {paginatedStaffs.length === 0 ? (
              <tr>
                <td colSpan={6} style={{ textAlign: "center", padding: "32px", color: "#64748b" }}>
                  No staff records found. Click &quot;Add Staff&quot; to create one.
                </td>
              </tr>
            ) : (
              paginatedStaffs.map((s) => (
                <tr key={s.id}>
                  <td>#{s.id}</td>
                  <td className="font-semibold">{s.name}</td>
                  <td>
                    <span className="barcode-tag">{s.phone || "—"}</span>
                  </td>
                  <td>{s.address || "—"}</td>
                  <td style={{ textAlign: "right", fontWeight: 700, color: "#055e37" }}>
                    ₹{Number(s.salary || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </td>
                  <td style={{ textAlign: "center" }}>
                    <div className="action-buttons" style={{ justifyContent: "center", gap: "6px" }}>
                      <button
                        type="button"
                        className="btn-icon edit-btn"
                        onClick={() => onEdit(s)}
                        title="Edit Staff Details"
                      >
                        Edit
                      </button>

                      <button
                        type="button"
                        className="btn-icon delete-btn"
                        onClick={() => onDelete(s)}
                        title="Delete Staff Record"
                      >
                        Delete
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && (
        <Pagination
          currentPage={safePage}
          totalPages={totalPages}
          pageSize={pageSize}
          totalItems={totalItems}
          onPageChange={setCurrentPage}
          onPageSizeChange={handlePageSizeChange}
        />
      )}
    </>
  );
};
