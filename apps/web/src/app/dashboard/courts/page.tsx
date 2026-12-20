import React from "react";
import { CourtInventoryManager } from "@/components/venue-os/CourtInventoryManager";

export default function DashboardCourtsPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Court Inventory
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Manage your badminton, pickleball, box cricket, and catalog courts.
        </p>
      </div>
      <CourtInventoryManager />
    </div>
  );
}
