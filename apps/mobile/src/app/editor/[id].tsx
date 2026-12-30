import { useLocalSearchParams } from "expo-router";
import { EditorScreen } from "@/components/editor/editor-screen";

export default function EditorRoute() {
  const params = useLocalSearchParams<{ id?: string }>();
  const id = typeof params.id === "string" ? params.id : "";
  return <EditorScreen conversionId={id} />;
}
