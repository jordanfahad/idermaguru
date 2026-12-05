export { default } from "@/app/(site)/privacy-policy/page";
export const dynamicParams = false;

export function generateStaticParams() {
  return ["web", "app-AE", "app-SA", "app-KW"].map((context) => ({ context }));
}
