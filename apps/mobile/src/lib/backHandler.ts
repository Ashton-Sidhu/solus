import { useIsFocused } from "@react-navigation/native";
import { useEffect, useEffectEvent } from "react";
import { BackHandler } from "react-native";

import { usePaneRole } from "../components/ui/Pane";

export function useHardwareBack(active: boolean, onBack: () => boolean) {
  const inSidebar = usePaneRole() === "sidebar";
  const focused = useIsFocused() || inSidebar;
  const handleBack = useEffectEvent(onBack);
  useEffect(() => {
    if (!active || !focused) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => handleBack());
    return () => subscription.remove();
  }, [active, focused]);
}
