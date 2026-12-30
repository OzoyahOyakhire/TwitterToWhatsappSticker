import { useLocalSearchParams } from "expo-router";
import { ExportScreen } from "@/components/export/export-screen";

export default function StickerRoute() {
  const params = useLocalSearchParams<{ id?: string }>();
  const id = typeof params.id === "string" ? params.id : "";
  return <ExportScreen stickerId={id} />;
}
