import React, { useEffect, useState } from "react";
import { Redirect } from "expo-router";
import { View } from "react-native";
import { spacing } from "@medora/design-system";
import { Skeleton } from "../src/ui/components";
import { useApp } from "../src/features/hooks";

export default function Index() {
  const app = useApp();
  const [hydrationTimedOut, setHydrationTimedOut] = useState(false);
  useEffect(() => {
    if (app.hydrated) return;
    // Fallback: never trap the user on a splash if hydration stalls.
    const id = setTimeout(() => setHydrationTimedOut(true), 1500);
    return () => clearTimeout(id);
  }, [app.hydrated]);
  const hydrated = app.hydrated || hydrationTimedOut;
  if (!hydrated) {
    return (
      <View style={{ flex: 1, padding: spacing[300], gap: spacing[200], justifyContent: "center" }} accessibilityLabel="Loading Medora">
        <Skeleton height={36} width="60%" /><Skeleton height={20} /><Skeleton height={20} width="80%" />
      </View>
    );
  }
  if (!app.onboarded) return <Redirect href={"/(onboarding)/welcome" as any} />;
  if (app.role === "clinician") return <Redirect href={"/(doctor)" as any} />;
  return <Redirect href={"/(patient)" as any} />;
}
