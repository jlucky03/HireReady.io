import { useState } from "react";
import { useAuthStore } from "./store/authStore";
import { authFetch } from "./config/api";
import { Badge, Button, Modal } from "./components/ui";

const plans = [
  { id: "starter", name: "Starter", credits: 10, price: 99 },
  { id: "growth", name: "Growth", credits: 25, price: 199 },
  { id: "pro", name: "Pro", credits: 50, price: 349 },
];

export default function BuyCredits({ onClose, showToast = (msg) => alert(msg) }) {
  const [loadingPlan, setLoadingPlan] = useState("");
  const { user, setUser } = useAuthStore();

  const loadRazorpay = () =>
    new Promise((resolve) => {
      if (window.Razorpay) {
        resolve(true);
        return;
      }
      const s = document.createElement("script");
      s.src = "https://checkout.razorpay.com/v1/checkout.js";
      s.onload = () => resolve(true);
      s.onerror = () => resolve(false);
      document.body.appendChild(s);
    });

  const buyPlan = async (planId) => {
    setLoadingPlan(planId);

    try {

      const orderRes = await authFetch("/api/payments/create-order", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ plan: planId }),
      });

      const order = await orderRes.json();
      if (!orderRes.ok) throw new Error(order.message || "Order creation failed.");

      const loaded = await loadRazorpay();
      if (!loaded || !window.Razorpay) {
        // Never show credits that were not paid for; the server balance is unchanged.
        throw new Error(
          "The payment service could not be loaded. Check your connection or ad blocker and try again."
        );
      }

      const options = {
        key: order.key || order.keyId,
        amount: order.amount,
        currency: order.currency || "INR",
        name: "HireReady",
        description: `${order.credits} Credits Purchase`,
        order_id: order.orderId,

        handler: async (response) => {
          try {
            const verifyRes = await authFetch("/api/payments/verify", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
              },
              body: JSON.stringify(response),
            });

            const verifyData = await verifyRes.json();

            if (!verifyRes.ok) {
              throw new Error(verifyData.message || "Payment verification failed.");
            }

            setUser?.({ ...user, credits: verifyData.credits });
            showToast?.("Credits added successfully!", "success");
            if (onClose) onClose();
          } catch (vErr) {
            showToast?.(vErr.message || "Verification failed.", "error");
          }
        },

        modal: {
          ondismiss: () => {
            showToast?.("Payment cancelled.", "warning");
          },
        },

        theme: { color: "#0f6b5f" },
      };

      const razorpay = new window.Razorpay(options);

      razorpay.on("payment.failed", function (response) {
        showToast?.(response?.error?.description || "Payment failed.", "error");
      });

      razorpay.open();
    } catch (err) {
      showToast?.(err.message || "Payment failed.", "error");
    } finally {
      setLoadingPlan("");
    }
  };

  // Cheapest price per credit gets a factual "best value" label.
  const bestValueId = plans.reduce((best, p) => (p.price / p.credits < best.price / best.credits ? p : best), plans[0]).id;

  return (
    <Modal title="Buy credits" onClose={onClose} width="max-w-3xl">
      <p className="-mt-1 text-[13px] text-muted">
        An interview uses 3 credits and a resume check uses 1. Payments are handled securely by Razorpay.
      </p>
      <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-3">
        {plans.map((p) => {
          const best = p.id === bestValueId;
          return (
            <div
              key={p.id}
              className={`flex flex-col justify-between rounded-xl border p-5 ${
                best ? "border-accent/50 bg-accent-tint/50 ring-1 ring-accent/30" : "border-line bg-surface"
              }`}
            >
              <div>
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-ink">{p.name}</h3>
                  {best && <Badge tone="accent">Lowest price per credit</Badge>}
                </div>
                <p className="tabular mt-4 font-display text-4xl font-semibold text-ink">{p.credits}</p>
                <p className="text-[13px] text-muted">credits · about {Math.floor(p.credits / 3)} interviews</p>
                <p className="tabular mt-4 text-xl font-semibold text-ink">₹{p.price}</p>
                <p className="tabular text-xs text-muted">₹{(p.price / p.credits).toFixed(2)} per credit</p>
              </div>
              <Button
                variant={best ? "accent" : "primary"}
                onClick={() => buyPlan(p.id)}
                disabled={Boolean(loadingPlan)}
                className="mt-5 w-full"
              >
                {loadingPlan === p.id ? "Opening checkout…" : `Buy ${p.name}`}
              </Button>
            </div>
          );
        })}
      </div>
    </Modal>
  );
}
