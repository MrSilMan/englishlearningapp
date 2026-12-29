"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { StatusBadge } from "@/components/status-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { StudentState } from "@/lib/student-state";
import { MoveForm, type MoveTarget } from "../move-form";

type Member = { id: string; name: string; phone: string; joined: string; state: StudentState };

const CHECKBOX = "size-4 align-middle accent-primary";

export function Members({ groupId, members, targets }: { groupId: string; members: Member[]; targets: MoveTarget[] }) {
  const t = useTranslations();
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  // Students who were just moved are no longer in the list.
  const selected = members.filter(({ id }) => checked.has(id));

  function toggle(id: string, isChecked: boolean) {
    setChecked((current) => {
      const next = new Set(current);
      if (isChecked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  return (
    <MoveForm
      sourceGroupId={groupId}
      targets={targets}
      submitLabel={t("move.submitCount", { count: selected.length })}
    >
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-10">
              <input
                type="checkbox"
                className={CHECKBOX}
                aria-label={t("groups.selectAll")}
                checked={selected.length === members.length}
                onChange={(event) => setChecked(new Set(event.target.checked ? members.map(({ id }) => id) : []))}
              />
            </TableHead>
            <TableHead>{t("groups.student")}</TableHead>
            <TableHead>{t("groups.state")}</TableHead>
            <TableHead className="hidden sm:table-cell">{t("groups.phone")}</TableHead>
            <TableHead className="hidden sm:table-cell">{t("groups.joined")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {members.map(({ id, name, phone, joined, state }) => (
            <TableRow key={id}>
              <TableCell>
                <input
                  type="checkbox"
                  className={CHECKBOX}
                  name="studentIds"
                  value={id}
                  aria-label={t("groups.select", { name })}
                  checked={checked.has(id)}
                  onChange={(event) => toggle(id, event.target.checked)}
                />
              </TableCell>
              <TableCell className="whitespace-normal">
                <Link href={`/alunos/${id}`} className="font-medium underline-offset-4 hover:underline">
                  {name}
                </Link>
              </TableCell>
              <TableCell>
                <StatusBadge kind="student" status={state} />
              </TableCell>
              <TableCell className="hidden sm:table-cell">{phone}</TableCell>
              <TableCell className="hidden sm:table-cell">{joined}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </MoveForm>
  );
}
