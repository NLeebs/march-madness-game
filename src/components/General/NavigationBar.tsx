"use client";
import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/infrastructure/db/supabaseClient";
import { useAuth } from "@/src/hooks";
import {
  BasketballSVG,
  Button,
  Dialog,
  UserAuthentication,
} from "@/src/components";
import { PRIMARY_COLOR, SECONDARY_COLOR } from "@/src/constants";
// Imported directly, not through the src/utils barrel (see endExpiredSession.ts).
import { noteDeliberateSignOut } from "@/src/utils/endExpiredSession";

export const NavigationBar = () => {
  const { user } = useAuth();
  const router = useRouter();

  const [isLoginDialogOpen, setIsLoginDialogOpen] = useState(false);
  const [openedTab, setOpenedTab] = useState<"login" | "signup">("login");

  // Close the dialog when someone logs in, however they log in (form, another tab). Adjusting
  // state during render, not in an effect, so the closed dialog never paints open.
  const [previousUser, setPreviousUser] = useState(user);
  if (user !== previousUser) {
    setPreviousUser(user);
    if (user && !previousUser) setIsLoginDialogOpen(false);
  }

  const handleHomeClick = () => {
    router.push("/");
  };

  const handleLogin = () => {
    setOpenedTab("login");
    setIsLoginDialogOpen(true);
  };

  const handleSignup = () => {
    setOpenedTab("signup");
    setIsLoginDialogOpen(true);
  };

  const handleLogout = async () => {
    noteDeliberateSignOut();
    const { error: logoutError } = await supabase.auth.signOut();
    if (logoutError) {
      console.error("Error logging out:", logoutError);
      throw new Error(logoutError.message);
    }
  };

  const handleDashboard = () => {
    router.push("/dashboard");
  };

  const homeButtonText = (
    <span className="text-2xl">
      Madness <span className="sm:inline hidden">the Game</span>
    </span>
  );

  const homeIcon = (
    <BasketballSVG
      size={36}
      seamColor={SECONDARY_COLOR}
      basketballColor={PRIMARY_COLOR}
    />
  );

  return (
    <>
      <nav className="w-full h-20 flex flex-row justify-between items-center px-2 sm:px-4 bg-gradient-to-r from-blue-500 from-70% to-blue-400 to-100% py-1">
        <div className="flex flex-row items-center gap-2">
          <Button
            onClick={handleHomeClick}
            backgroundColor="transparent"
            text={homeButtonText}
            className="pl-0 pr-2 sm:pr-6 text-2xl hover:scale-none"
            icon={homeIcon}
          />
        </div>
        {user ? (
          <div className="flex flex-row items-center gap-1 sm:gap-2">
            <Button
              onClick={handleDashboard}
              backgroundColor={PRIMARY_COLOR}
              text="Dashboard"
              className="py-3 px-2 sm:px-4 text-base sm:text-lg"
            />
            <Button
              onClick={handleLogout}
              backgroundColor="transparent"
              text="Logout"
              className="p-2 sm:p-4 text-base sm:text-lg shadow-none"
            />
          </div>
        ) : (
          <div className="flex flex-row items-center gap-2">
            <Button
              onClick={handleLogin}
              backgroundColor="transparent"
              text="Login"
              className="p-2 sm:p-4 shadow-none"
            />
            <Button
              onClick={handleSignup}
              backgroundColor={PRIMARY_COLOR}
              text="Signup"
              className="py-3 px-4"
            />
          </div>
        )}
      </nav>
      <Dialog
        isOpen={isLoginDialogOpen}
        onClose={() => setIsLoginDialogOpen(false)}
        dialogBackgroundColor="transparent"
        dialogBorderColor="transparent"
        hasCloseButton={false}
        overlayOpacity={0.8}
        ariaLabel="Login"
      >
        <UserAuthentication openedTab={openedTab} />
      </Dialog>
    </>
  );
};
