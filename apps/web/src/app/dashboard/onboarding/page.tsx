import React from "react";
import { OnboardingForm } from "@/components/venue-os/OnboardingForm";

export default function VenueOnboardingPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Venue Onboarding
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Register your turf or court arena to unlock direct 0%-commission
          booking links and real-time slot management.
        </p>
      </div>
      <OnboardingForm />
    </div>
  );
}
