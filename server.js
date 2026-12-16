// ============================================================================
// VÉRTICE ROUGE ESSÊNCIAS — BACKEND DE PAGAMENTOS & WEBHOOK CORVENPAY
// ============================================================================
const express = require("express");
const cors = require("cors");
require("dotenv").config();

const app = express();
const PORT = process.env.PORT || 3000;

const CORVENPAY_BASE_URL =
  process.env.CORVENPAY_BASE_URL || "https://app.corvenpay.com/v1";
const CORVENPAY_SECRET_KEY =
  process.env.CORVENPAY_SECRET_KEY ||
  "sk_live_GiYtkUjRZa5Em0vu8ou1QOwFt2Djv-_5";

const transactionsStore = new Map();

app.use(cors());
app.use(express.json());
app.use(express.static("."));

function getGatewayAuthHeader() {
  return "Basic " + Buffer.from(`${CORVENPAY_SECRET_KEY}:x`).toString("base64");
}

// 1. CRIAR COBRANÇA PIX OU CARTÃO NA CORVENPAY
app.post("/api/checkout/create", async (req, res) => {
  try {
    const payload = req.body;

    const publicHost = req.headers["x-forwarded-host"] || req.headers.host;
    const protocol = req.headers["x-forwarded-proto"] || "https";
    if (publicHost && !publicHost.includes("localhost")) {
      payload.postbackUrl = `${protocol}://${publicHost}/api/webhooks/corvenpay`;
    }

    const gatewayResponse = await fetch(`${CORVENPAY_BASE_URL}/transactions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        Authorization: getGatewayAuthHeader(),
      },
      body: JSON.stringify(payload),
    });

    const data = await gatewayResponse.json();

    if (!gatewayResponse.ok) {
      return res.status(gatewayResponse.status).json({
        error: true,
        message: data.message || "Erro ao criar transação na gateway.",
        details: data,
      });
    }

    const txId = String(data.id);
    transactionsStore.set(txId, {
      id: txId,
      status: data.status || "waiting_payment",
      amount: payload.amount,
      paymentMethod: payload.paymentMethod,
      customer: {
        name: payload.customer?.name,
        email: payload.customer?.email,
        phone: payload.customer?.phone,
      },
      updatedAt: new Date().toISOString(),
    });

    return res.status(200).json(data);
  } catch (error) {
    console.error("[Gateway Create Error]:", error);
    return res.status(500).json({
      error: true,
      message: "Falha interna ao comunicar com o servidor de pagamentos.",
    });
  }
});

// 2. CONSULTAR STATUS REAL DA TRANSAÇÃO
app.get("/api/checkout/status/:id", async (req, res) => {
  const txId = String(req.params.id);

  const cached = transactionsStore.get(txId);
  if (cached && (cached.status === "paid" || cached.status === "approved")) {
    return res.status(200).json(cached);
  }

  try {
    const gatewayResponse = await fetch(
      `${CORVENPAY_BASE_URL}/transactions/${encodeURIComponent(txId)}`,
      {
        method: "GET",
        headers: {
          Accept: "application/json",
          Authorization: getGatewayAuthHeader(),
        },
      }
    );

    if (!gatewayResponse.ok) {
      return res
        .status(gatewayResponse.status)
        .json({ id: txId, status: "waiting_payment" });
    }

    const data = await gatewayResponse.json();
    const currentStatus = data.status || "waiting_payment";

    transactionsStore.set(txId, {
      ...(cached || {}),
      id: txId,
      status: currentStatus,
      updatedAt: new Date().toISOString(),
    });

    return res.status(200).json({ id: txId, status: currentStatus });
  } catch (error) {
    console.error("[Gateway Status Error]:", error);
    return res
      .status(200)
      .json({ id: txId, status: cached?.status || "waiting_payment" });
  }
});

// 3. WEBHOOK OFICIAL (CONFIRMAÇÃO AUTOMÁTICA DO BANCO)
app.post("/api/webhooks/corvenpay", (req, res) => {
  try {
    const event = req.body;
    const txData = event.data || event;
    const txId = String(txData.id || "");
    const status = txData.status;

    if (txId && status) {
      const existing = transactionsStore.get(txId) || {};
      transactionsStore.set(txId, {
        ...existing,
        id: txId,
        status,
        paidAt:
          status === "paid" || status === "approved"
            ? new Date().toISOString()
            : null,
        updatedAt: new Date().toISOString(),
      });
      console.log(`[Webhook CorvenPay] Transação ${txId} atualizada para: ${status}`);
    }

    return res.status(200).json({ received: true });
  } catch (err) {
    console.error("[Webhook Error]:", err);
    return res.status(400).json({ received: false });
  }
});

app.listen(PORT, () => {
  console.log(`Servidor Vértice Rouge Essências rodando na porta ${PORT}`);
});
