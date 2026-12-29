"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

const EVERY_MS = 3000;

type WaitForPaymentProps = {
  title: string;
  text: string;
  /** Replaces the text when the answer takes longer than usual. */
  slowText: string;
  slowAfterMs: number;
};

/** Reloads the page's data until the payment is confirmed or refused, and less often once it is slow. */
export function WaitForPayment({ title, text, slowText, slowAfterMs }: WaitForPaymentProps) {
  const router = useRouter();
  const [checks, setChecks] = useState(0);
  const isSlow = checks * EVERY_MS >= slowAfterMs;

  useEffect(() => {
    const timer = setTimeout(
      () => {
        router.refresh();
        setChecks((count) => count + 1);
      },
      isSlow ? EVERY_MS * 5 : EVERY_MS,
    );
    return () => clearTimeout(timer);
  }, [checks, isSlow, router]);

  return (
    <div role="status">
      <h1 className="text-2xl font-semibold">{title}</h1>
      <p className="mt-3">{isSlow ? slowText : text}</p>
    </div>
  );
}
