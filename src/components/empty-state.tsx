import { Card, CardContent } from "@/components/ui/card";

export function EmptyState({ children }: { children: string }) {
  return (
    <Card>
      <CardContent className="py-6 text-center text-muted-foreground">{children}</CardContent>
    </Card>
  );
}
