export { default } from "@/app/(site)/privacy-policy/page";
export const dynamicParams = false;

export function generateStaticParams() {
  return [{ context: "web" }, { context: "app" }];
}
