import { redirect } from "next/navigation";

/* Injection moulding (D-079) opens on its orders. */
export default function MouldingPage() {
  redirect("/moulding/orders");
}
