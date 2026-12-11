"use client";

export function PrintButton() {
  return (
    <div className="no-print sticky top-0 z-10 flex justify-center gap-2 bg-[#0f2c4a] p-2">
      <button onClick={() => window.print()} className="min-h-11 rounded-lg bg-white px-5 font-semibold text-[#0f2c4a]">Print</button>
      <button onClick={() => window.close()} className="min-h-11 rounded-lg border border-white/50 px-5 font-semibold text-white">Close</button>
    </div>
  );
}
