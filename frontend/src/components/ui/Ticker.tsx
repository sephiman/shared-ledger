import type { ReactNode } from "react";

/** A ticker, ISIN or provider symbol. Opted out of browser page translation, which rewrites tickers that happen
 *  to be words in some language (SOL → "SUN", KAS → "WHAT", SUI → "ON"). */
export function Ticker({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span className={className ? `notranslate ${className}` : "notranslate"} translate="no">
      {children}
    </span>
  );
}
