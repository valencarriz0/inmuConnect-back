import "../test-support/environment.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import nodemailer from "nodemailer";

test("los correos incluyen un botón de marca, el logo embebido y una versión de texto", async (t) => {
  const transport = nodemailer.createTransport({ streamTransport: true, buffer: true });
  const send = t.mock.method(transport, "sendMail");
  t.mock.method(nodemailer, "createTransport", () => transport);
  const { mailer } = await import("../src/integrations/mail/mailer.js");
  const to = "ana@example.com";
  const token = "enlace+&";
  const verificationUrl = "http://localhost:5173/verificar-correo?token=enlace%2B%26";
  const resetUrl = "http://localhost:5173/restablecer-contrasena?token=enlace%2B%26";
  const propertyUrl = "http://localhost:5173/detail/123";

  await mailer.sendVerificationEmail({ to, token });
  await mailer.sendPasswordResetEmail({ to, token });
  await mailer.sendEmailChangeConfirmation({ to, token });
  await mailer.sendSearchAlertEmail({
    to,
    alertName: '<b>Mi alerta</b>',
    property: {
      id: "123",
      title: 'Casa "Verde" & Patio',
      city: { name: "Rosario" },
      operationType: "sale",
      propertyType: "house",
      currency: "USD",
      price: "123456.78",
    },
  });
  await mailer.sendPublisherRevocationEmail({
    to, name: "Ana <Pérez>", reason: "Solicitud de la persona titular & revisión", pausedCount: 1,
  });
  await mailer.sendPublisherRevocationEmail({ to, name: "Ana Pérez", pausedCount: 0, voluntary: true });

  assert.equal(send.mock.callCount(), 6);
  const actions = [
    ["Verificar correo", verificationUrl],
    ["Restablecer contraseña", resetUrl],
    ["Confirmar nuevo correo", `${verificationUrl}&cambio=correo`],
    ["Ver propiedad", propertyUrl],
    ["Ver mi cuenta", "http://localhost:5173/profile"],
    ["Ver mi cuenta", "http://localhost:5173/profile"],
  ];
  for (const [index, call] of send.mock.calls.entries()) {
    const [{ from, to: recipient, html, text, attachments }] = call.arguments;
    const [label, url] = actions[index];
    const htmlUrl = url.replaceAll("&", "&amp;");
    assert.equal(from, "InmuConnect <no-reply@test.local>");
    assert.equal(recipient, to);
    assert.ok(html.includes(`<a href="${htmlUrl}"`));
    assert.ok(html.includes(`>${label}</a>`));
    assert.match(html, /background-color:#cafb42/);
    assert.ok(html.includes(`src="cid:${attachments[0].cid}"`));
    assert.ok(text.includes(`${label}: ${url}`));

    const mime = (await call.result).message.toString();
    assert.match(mime, /multipart\/alternative/);
    assert.match(mime, /Content-Type: text\/plain/);
    assert.match(mime, /Content-Type: text\/html/);
    assert.match(mime, /Content-ID: <logo@inmuconnect>/);
    assert.match(mime, /Content-Disposition: inline/);
  }

  const reset = send.mock.calls[1].arguments[0];
  assert.match(reset.html, /Este enlace vence en 15 minutos/);
  assert.match(reset.text, /Este enlace vence en 15 minutos/);
  const alert = send.mock.calls[3].arguments[0];
  assert.match(alert.html, /&lt;b&gt;Mi alerta&lt;\/b&gt;/);
  assert.doesNotMatch(alert.html, /<b>Mi alerta<\/b>/);
  assert.match(alert.html, /Casa &quot;Verde&quot; &amp; Patio/);
  assert.match(alert.html, /Venta · Casa/);
  assert.match(alert.text, /Rosario\nUSD 123\.456,78/);
  const revocation = send.mock.calls[4].arguments[0];
  assert.match(revocation.html, /Estimado\/a Ana &lt;Pérez&gt;,/);
  assert.match(revocation.html, /Solicitud de la persona titular &amp; revisión/);
  assert.match(revocation.text, /Le comunicamos que el equipo de administración/);
  assert.match(revocation.text, /Atentamente,\nEquipo de InmuConnect/);
  const voluntary = send.mock.calls[5].arguments[0];
  assert.match(voluntary.text, /la baja como publicador que solicitó/);
  assert.doesNotMatch(voluntary.text, /Motivo de la decisión|equipo de administración/);
});
