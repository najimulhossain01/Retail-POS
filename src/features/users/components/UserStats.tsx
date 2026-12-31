import React from "react";
import { StaffSummaryStats } from "../types";

interface UserStatsProps {
  stats: StaffSummaryStats;
}

export const UserStats: React.FC<UserStatsProps> = ({ stats }) => {
  return (
    <div className="stats-grid">
      <div className="stat-card">
        <span className="stat-label">TOTAL STAFFS</span>
        <span className="stat-value">{stats.totalStaffs}</span>
      </div>
      <div className="stat-card">
        <span className="stat-label">TOTAL MONTHLY SALARY</span>
        <span className="stat-value" style={{ color: "#055e37" }}>
          ₹{stats.totalMonthlySalary.toLocaleString("en-IN", { maximumFractionDigits: 2 })}
        </span>
      </div>
      <div className="stat-card">
        <span className="stat-label">AVERAGE SALARY</span>
        <span className="stat-value" style={{ color: "#1d4ed8" }}>
          ₹{stats.averageSalary.toLocaleString("en-IN", { maximumFractionDigits: 2 })}
        </span>
      </div>
    </div>
  );
};
