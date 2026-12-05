import { useEffect, useRef, useState, type CSSProperties } from "react";
import { drawPart, pageParts, type Part, type ProcessOptions } from "../../reader/imageProcessing";

function PartCanvas({ img, part, className, style }: { img: HTMLImageElement; part: Part; className?: string; style?: CSSProperties }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current) drawPart(ref.current, img, part);
  }, [img, part]);
  return <canvas ref={ref} className={className} style={style} />;
}

const partSize = (p: Part) => (p.rotate ? { w: p.rect.h, h: p.rect.w } : { w: p.rect.w, h: p.rect.h });

/**
 * One page image, shown as is or, when border cropping / wide-page splitting / rotating applies,
 * as canvas pieces. In the long strip every piece is stacked; in paged mode only `part` is shown
 * (-1 = the last one) and `onLayout` reports how many pieces there are and the shown one's size.
 */
export default function PageView({
  src,
  options,
  strip,
  part = 0,
  onLayout,
  className,
  style,
  lazy,
}: {
  src: string;
  options: ProcessOptions;
  strip: boolean;
  part?: number;
  onLayout?: (count: number, width: number, height: number) => void;
  className?: string;
  style?: CSSProperties;
  lazy?: boolean;
}) {
  const imgRef = useRef<HTMLImageElement>(null);
  const [loaded, setLoaded] = useState<HTMLImageElement | null>(null);
  const [failed, setFailed] = useState(false);
  const { crop, split, splitInvert, rotate, rotateInvert, rtl } = options;
  const active = crop || split || rotate;
  // undefined until the loaded image has been looked at.
  const [parts, setParts] = useState<Part[] | null | undefined>(undefined);

  useEffect(() => {
    if (!loaded) return;
    setParts(active ? pageParts(loaded, { crop, split, splitInvert, rotate, rotateInvert, rtl }) : null);
  }, [loaded, active, crop, split, splitInvert, rotate, rotateInvert, rtl]);

  const index = parts ? (part < 0 ? parts.length - 1 : Math.min(part, parts.length - 1)) : 0;
  const shown = parts?.[index];
  useEffect(() => {
    if (!loaded || !onLayout || (active && parts === undefined)) return;
    const size = shown ? partSize(shown) : { w: loaded.naturalWidth, h: loaded.naturalHeight };
    onLayout(parts?.length ?? 1, size.w, size.h);
    // onLayout is a fresh closure each render; the values are what matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, parts, shown]);

  if (failed) {
    return (
      <div className={`flex min-h-[40vh] items-center justify-center text-sm text-m-muted ${strip ? "w-full" : ""}`}>
        <span className="rounded-full bg-black/50 px-4 py-2">⚠</span>
      </div>
    );
  }

  if (loaded && parts) {
    if (strip) {
      return (
        <>
          {parts.map((p, i) => (
            <PartCanvas key={i} img={loaded} part={p} className={className} style={style} />
          ))}
        </>
      );
    }
    return shown ? <PartCanvas img={loaded} part={shown} className={className} style={style} /> : null;
  }
  return (
    <img
      ref={imgRef}
      src={src}
      crossOrigin="anonymous"
      loading={lazy ? "lazy" : "eager"}
      decoding="async"
      draggable={false}
      alt=""
      onLoad={(e) => setLoaded(e.currentTarget)}
      onError={() => setFailed(true)}
      className={className}
      // Hidden until processed, so a page doesn't flash uncropped first.
      style={active && parts === undefined ? { ...style, visibility: "hidden" } : style}
    />
  );
}
