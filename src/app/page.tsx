import { getTranslations } from "next-intl/server";

export default async function HomePage() {
  const t = await getTranslations("home");
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-3 px-6">
      <h1 className="text-3xl font-semibold tracking-tight">NewFluent</h1>
      <p className="text-muted-foreground">{t("intro")}</p>
    </main>
  );
}
