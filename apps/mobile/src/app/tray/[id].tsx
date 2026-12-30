import { useLocalSearchParams } from "expo-router";
import { TrayScreen } from "@/components/tray/tray-screen";

export default function TrayRoute() {
  const params = useLocalSearchParams<{ id?: string }>();
  const id = typeof params.id === "string" ? params.id : "";
  return <TrayScreen stickerId={id} />;
}
