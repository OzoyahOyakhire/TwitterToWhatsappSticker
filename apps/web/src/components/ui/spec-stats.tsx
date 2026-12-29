import { STICKER_SPEC } from "@whatsapp-sticker/shared/media";
import { formatBytes, formatSeconds } from "@/lib/client/format";
import { cn } from "@/lib/utils";

/**
 * The three hard numbers every finished sticker has to hit. Shared by the
 * editor's ready state and the export page.
 */
export function SpecStats({
  size,
  durationSeconds,
  className,
}: {
  size: number;
  durationSeconds: number;
  className?: string;
}) {
  const cells = [
    { label: "Size", value: formatBytes(size) },
    { label: "Length", value: formatSeconds(durationSeconds) },
    { label: "Canvas", value: `${STICKER_SPEC.width}×${STICKER_SPEC.height}` },
  ];

  return (
    <dl
      className={cn(
        "grid grid-cols-3 overflow-hidden rounded-[0.95rem] border-[1.5px] border-ink bg-paper",
        className,
      )}
    >
      {cells.map((cell, index) => (
        <div
          key={cell.label}
          className={cn(
            "min-w-0 px-2 py-2.5 sm:px-3 sm:py-3",
            index < cells.length - 1 && "border-r border-ink/15",
          )}
        >
          <dt className="label-mono text-[9.5px] leading-none font-bold text-ink-mute sm:text-[10px]">
            {cell.label}
          </dt>
          <dd className="mt-1 text-[15px] leading-none font-extrabold tracking-[-0.01em] whitespace-nowrap min-[400px]:text-base md:text-lg">
            {cell.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
