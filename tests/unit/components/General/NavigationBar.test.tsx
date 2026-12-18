import "@testing-library/jest-dom/vitest";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { supabase } from "@/infrastructure/db/supabaseClient";
import { NavigationBar } from "@/src/components/General/NavigationBar";
import { noteDeliberateSignOut } from "@/src/utils/endExpiredSession";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
const auth = vi.hoisted(() => ({ user: { id: "u1" } as { id: string } | null }));
vi.mock("@/src/hooks", () => ({ useAuth: () => ({ user: auth.user }) }));
vi.mock("@/src/utils/endExpiredSession", () => ({ noteDeliberateSignOut: vi.fn() }));
vi.mock("@/src/components", () => ({
  BasketballSVG: () => null,
  Button: ({ text, onClick }: { text: React.ReactNode; onClick: () => void }) => (
    <button onClick={onClick}>{text}</button>
  ),
  Dialog: ({ isOpen }: { isOpen: boolean }) => (isOpen ? <div role="dialog" /> : null),
  UserAuthentication: () => null,
}));

describe("NavigationBar logout", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.user = { id: "u1" };
    vi.mocked(supabase.auth.signOut).mockResolvedValue({ error: null });
  });

  it("marks the sign-out as deliberate before it signs out, so in-flight 401s show no session-ended toast", async () => {
    render(<NavigationBar />);

    fireEvent.click(screen.getByText("Logout"));

    await waitFor(() => expect(supabase.auth.signOut).toHaveBeenCalled());
    expect(noteDeliberateSignOut).toHaveBeenCalled();
    expect(vi.mocked(noteDeliberateSignOut).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(supabase.auth.signOut).mock.invocationCallOrder[0],
    );
  });
});

describe("NavigationBar login dialog", () => {
  beforeEach(() => {
    auth.user = null;
  });

  it("closes the dialog when the player logs in", () => {
    const { rerender } = render(<NavigationBar />);
    fireEvent.click(screen.getByText("Login"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    auth.user = { id: "u1" };
    rerender(<NavigationBar />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("does not reopen the dialog after logout", () => {
    const { rerender } = render(<NavigationBar />);
    fireEvent.click(screen.getByText("Login"));
    auth.user = { id: "u1" };
    rerender(<NavigationBar />);
    auth.user = null;
    rerender(<NavigationBar />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
