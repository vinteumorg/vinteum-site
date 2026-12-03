"use client";

import { useEffect } from "react";
import { captureSignupVisit } from "@/lib/newsletter/signup-attribution";

export function SignupAttributionCapture() {
    useEffect(() => { captureSignupVisit(); }, []);
    return null;
}
