import { FeatureView } from "@/components/site/feature-page";
import { FEATURE_PAGES } from "@/content/site-pages";
import { publicMetadata } from "@/lib/site";

const page = FEATURE_PAGES.find((p) => p.path === "/online-draw")!;

export const metadata = publicMetadata(page);

export default function Page() {
  return <FeatureView page={page} />;
}
