import { useEffect, useState } from "react";
import { authFetch } from "./config/api";
import { Badge, EmptyState, Modal, Notice } from "./components/ui";

export default function PaymentHistory({ onClose }) {
  const [payments, setPayments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => {
    const fetchHistory = async () => {
      try {

        const res = await authFetch("/api/payments/history", {
        });

        const data = await res.json();

        // Strictly guarantee payments is an array
        if (Array.isArray(data)) {
          setPayments(data);
        } else if (Array.isArray(data?.payments)) {
          setPayments(data.payments);
        } else if (Array.isArray(data?.history)) {
          setPayments(data.history);
        } else {
          setPayments([]);
          if (!res.ok) setErrorMsg(data?.message || "Failed to load payment history");
        }
      } catch (err) {
        console.error("Billing fetch error:", err);
        setErrorMsg("Network error loading billing history.");
        setPayments([]);
      } finally {
        setLoading(false);
      }
    };

    fetchHistory();
  }, []);

  const statusTone = (status) => (status === "paid" || status === "completed" || !status ? "good" : status === "failed" ? "bad" : "warn");

  return (
    <Modal title="Billing history" onClose={onClose} width="max-w-2xl">
      {loading ? (
        <p className="py-8 text-center text-[13px] text-muted">Loading transactions…</p>
      ) : errorMsg ? (
        <Notice tone="bad">{errorMsg}</Notice>
      ) : payments.length === 0 ? (
        <EmptyState title="No payments yet" text="Credit purchases will appear here." />
      ) : (
        <table className="w-full text-left text-[13px]">
          <thead className="text-xs text-muted">
            <tr className="border-b border-line">
              <th className="py-2.5 pr-4 font-medium">Date</th>
              <th className="py-2.5 pr-4 font-medium">Credits</th>
              <th className="py-2.5 pr-4 font-medium">Amount</th>
              <th className="py-2.5 font-medium">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {payments.map((p, idx) => (
              <tr key={p._id || p.orderId || idx}>
                <td className="py-3 pr-4 text-ink-2">
                  {p.createdAt
                    ? new Date(p.createdAt).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })
                    : "Recent"}
                </td>
                <td className="tabular py-3 pr-4 font-medium text-ink">+{p.credits || 0}</td>
                <td className="tabular py-3 pr-4 text-ink">
                  ₹{typeof p.amount === "number" ? (p.amount > 1000 ? p.amount / 100 : p.amount) : 0}
                </td>
                <td className="py-3">
                  <Badge tone={statusTone(p.status)} className="capitalize">
                    {p.status || "Completed"}
                  </Badge>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Modal>
  );
}
