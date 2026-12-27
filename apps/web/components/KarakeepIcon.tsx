import KaraKeepXFull from "@/public/icons/karakeepx-full.svg";

export default function KarakeepLogo({ height }: { height: number }) {
  return (
    <span className="flex items-center">
      <KaraKeepXFull height={height} className={`fill-foreground`} />
    </span>
  );
}
