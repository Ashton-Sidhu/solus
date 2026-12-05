import { createContext } from "react";
import type { VerticalHinge } from "../lib/layout";

export const WindowHingeContext = createContext<VerticalHinge | null>(null);
