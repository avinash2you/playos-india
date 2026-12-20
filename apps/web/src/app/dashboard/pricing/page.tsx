import React from "react";
import { PricingMatrixEditor } from "@/components/venue-os/PricingMatrixEditor";

export default function DashboardPricingPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Dynamic Pricing Matrix
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Configure weekday base, peak evening, and weekend hourly rates in ₹.
        </p>
      </div>
      <PricingMatrixEditor />
    </div>
  );
}
