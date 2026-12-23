import { Mark } from "@/components/brand/mark";
import { LoadingSpinner } from "@/components/ui/loading-spinner";

export default function Loading() {
  if (process.env.NEXT_PUBLIC_CLOSED_BETA !== "1")
    return <LoadingSpinner variant="screen" />;
  return (
    <div
      role="status"
      className="flex min-h-[70svh] flex-col items-center justify-center gap-4 bg-[#fcf8ef] font-serif text-xl text-[#193f2c]"
    >
      <Mark size={72} animate />
      券問 QuanWen<span className="sr-only">載入中</span>
    </div>
  );
}
