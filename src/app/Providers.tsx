"use client";
import React, { useState } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { createQueryClient } from "./createQueryClient";
import { AuthProvider } from "@/src/components/Context/AuthProvider";
import { Toaster } from "@/src/components/UI/shadComponents/sonner";

export const Providers = ({ children }: { children: React.ReactNode }) => {
  const [queryClient] = useState(createQueryClient);

  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>{children}</AuthProvider>
      <Toaster />
    </QueryClientProvider>
  );
};
