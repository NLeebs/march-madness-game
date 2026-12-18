"use client";
import React from "react";
// Direct import, not the components barrel: the crash screen must load even when the
// rest of the app (e.g. the Supabase client) cannot.
import { Button } from "@/src/components/UI/Button";
import { PRIMARY_COLOR } from "@/src/constants";

interface CrashScreenProps {
  buttonText: string;
}

/** Shown in place of a crashed page. The button does a full page load of the home page. */
export const CrashScreen: React.FC<CrashScreenProps> = ({ buttonText }) => (
  <main className="flex min-h-screen flex-col items-center justify-center gap-6 bg-gradient-to-br from-blue-300 from-50% to-blue-50 to-80% px-4 text-center">
    <h1 className="text-3xl font-bold text-neutral-900">Something went wrong</h1>
    <p className="max-w-md text-lg text-neutral-800">
      Turnover! A crash report is already on the coach&apos;s desk.
    </p>
    <Button
      text={buttonText}
      backgroundColor={PRIMARY_COLOR}
      // A full load of / on purpose: the crash screen must work when the app's router can't.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      onClick={() => window.location.assign("/")}
    />
  </main>
);
