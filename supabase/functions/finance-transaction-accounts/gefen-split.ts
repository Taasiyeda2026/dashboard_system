// One Edge invocation per source, then one per payer. No Graph send endpoint.
const enc = encodeURIComponent;
const property =
  "String {fe840b5e-3427-421b-a522-224fbb1c2c65} Name FinanceGefenGroup";
const bytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

const introduction = "מצורפים חשבונות עסקה עבור הפעילות שבוצעה במסגרת תוכניות תעשיידע.";
// Match only the former system sentence, including Outlook's HTML space encoding.
const previous = /מצורפים(?:\s|&nbsp;)+חשבונות(?:\s|&nbsp;)+העסקה(?:\s|&nbsp;)+לפי(?:\s|&nbsp;)+תוכניות(?:\s|&nbsp;)+גפ(?:״|&#1524;|&quot;|")ן(?:\s|&nbsp;)+במקום(?:\s|&nbsp;)+החשבונות(?:\s|&nbsp;)+הקודמים\./gu;

export async function handleGefenSplit(
  d: any,
  admin: any,
  user: any,
  token: string,
  input: any,
) {
  const { data, error } = await user.auth.getUser();
  if (error || !data.user || !token) throw Error("connection");
  const actor = data.user.id,
    lease = crypto.randomUUID();
  const rpc = async (name: string, args: any) => {
    const r = await admin.rpc(name, {
      p_actor: actor,
      p_token: lease,
      ...args,
    });
    if (r.error) throw Error(r.error.message);
    return r.data;
  };
  const graph = (path: string, opts?: any) => d.graph(token, path, opts);
  const { drive, folder, mailbox } = d.target;
  async function verifyOwner(box: string, recipients: string[]) {
    if (
      !/^[^@\s]+@think\.org\.il$/i.test(box) ||
      !recipients.length ||
      recipients.some((x) => !/^\S+@[^@\s]+\.\S+$/.test(x)) ||
      (mailbox &&
        (box.toLowerCase() !== mailbox ||
          recipients.some((x) => x.toLowerCase() !== mailbox)))
    )
      throw Error("owner");
    const own = await graph("/me/mailFolders/drafts?$select=id");
    if (
      !own.id ||
      own.id !==
        (await graph("/users/" + enc(box) + "/mailFolders/drafts?$select=id"))
          .id
    )
      throw Error("owner");
  }
  async function verifyFiles(path: string, docs: any[]) {
    const files = await graph(path + "/attachments");
    if (files["@odata.nextLink"] || files.value.length !== docs.length)
      throw Error("uncertain");
    for (const doc of docs) {
      const file = files.value.find((f: any) => f.name === doc.name);
      if (
        !file?.contentBytes ||
        (await d.pdfHash(bytes(file.contentBytes))) !== doc.hash
      )
        throw Error("uncertain");
    }
  }
  async function cleanCopy(path: string, msg: any, subject: string) {
    const content = msg.body?.content;
    if (typeof content !== "string") throw Error("uncertain");
    const clean = content.replace(previous, introduction);
    const changed = content !== clean;
    if (!changed && subject === msg.subject) return;
    if (!msg["@odata.etag"]) throw Error("uncertain");
    await graph(path, {
      method: "PATCH",
      headers: { "If-Match": msg["@odata.etag"] },
      body: JSON.stringify({
        ...(subject !== msg.subject ? { subject } : {}),
        ...(changed ? { body: { contentType: msg.body.contentType, content: clean } } : {}),
      }),
    });
    const saved = await graph(path + "?$select=isDraft,subject,body");
    if (!saved.isDraft || saved.subject !== subject ||
        (changed && !saved.body?.content?.includes(introduction)))
      throw Error("uncertain");
  }
  if (input.cleanDrafts === true) {
    const jobs = async (done: string | null) => {
      const result = await admin.rpc("finance_gefen_copy_jobs", {
        p_actor: actor, p_done: done,
      });
      if (result.error) throw Error("uncertain");
      return result.data;
    };
    const pending = await jobs(null);
    let remaining = pending.length;
    for (const job of pending) {
      try {
        await verifyOwner(job.mailbox, [job.mailbox]);
        const path = "/me/messages/" + enc(job.id);
        const msg = await graph(path + "?$select=isDraft,subject,body");
        if (msg.isDraft === true) {
          await verifyFiles(path, job.docs);
          if (!job.docs.every((doc: any) => msg.subject.includes(doc.number)))
            throw Error("uncertain");
          await cleanCopy(path, msg, msg.subject);
        } else if (msg.isDraft !== false) throw Error("uncertain");
        await jobs(job.id);
        remaining--;
      } catch { /* Keep failures pending without blocking other customers. */ }
    }
    return { remaining };
  }
  const access = await d.graphToken();
  await d.validateTransactionFolder(access, drive, folder);
  if (input.confirm) {
    // Check the delegated mailbox before reserving numbers. Only the server
    // determines the recipient set for each document.
    const owner = await admin
      .from("finance_transaction_accounts")
      .select("outlook_owner_mailbox")
      .eq("id", input.confirm[0].id)
      .eq("outlook_owner_id", actor)
      .single();
    if (owner.error || !owner.data?.outlook_owner_mailbox) throw Error("owner");
    await verifyOwner(owner.data.outlook_owner_mailbox, [
      owner.data.outlook_owner_mailbox,
    ]);
    const confirmed = await rpc("finance_gefen_confirm", {
      p_plans: input.confirm,
      p_numbers: input.numbers,
    });
    return { confirmed };
  }
  const headers = { Authorization: "Bearer " + access };
  async function download(item: string, hash: string) {
    const response = await d.fetch(
      "https://graph.microsoft.com/v1.0/drives/" +
        enc(drive) +
        "/items/" +
        enc(item) +
        "/content",
      { headers },
    );
    if (!response.ok) throw Error("pdf");
    const pdf = new Uint8Array(await response.arrayBuffer());
    if ((await d.pdfHash(pdf)) !== hash) throw Error("pdf");
    return pdf;
  }
  async function retire(a: any, siblings: any[]) {
    let id = a.outlook_message_id;
    if (!id) {
      const filter =
        "singleValueExtendedProperties/Any(ep: ep/id eq 'String {fe840b5e-3427-421b-a522-224fbb1c2c65} Name FinanceAccountId' and ep/value eq '" +
        a.id +
        "')";
      const found = await graph(
        "/me/messages?$filter=" + enc(filter) + "&$select=id&$top=2",
      );
      if (found.value.length > 1 || found["@odata.nextLink"])
        throw Error("old_draft");
      id = found.value[0]?.id;
      if (!id && a.outlook_creation_started_at) throw Error("old_draft");
      if (!id) return;
    }
    const path = "/me/messages/" + enc(id);
    const current = await graph(path + "?$select=isDraft,subject");
    if (current.isDraft === false) return;
    const marker = "טיוטה ריקה — אין לשלוח";
    const retired = current.subject === marker ||
      current.subject === "פיצול גפ״ן — אין לשלוח " + a.transaction_account_number;
    const list = await graph(path + "/attachments");
    const expected = new Set(
      siblings
        .filter((x) => x.outlook_message_id === a.outlook_message_id)
        .map((x) => x.pdf_sha256),
    );
    if (!current.isDraft || list["@odata.nextLink"]) throw Error("old_draft");
    if (!retired && list.value.length !== expected.size)
      throw Error("old_draft");
    for (const file of list.value) {
      if (
        !file.contentBytes ||
        !expected.delete(await d.pdfHash(bytes(file.contentBytes)))
      )
        throw Error("old_draft");
    }
    if (!list.value.length && retired) return;
    await graph(path, {
      method: "PATCH",
      body: JSON.stringify({
        subject: marker,
        toRecipients: [],
        ccRecipients: [],
        bccRecipients: [],
        body: { contentType: "Text", content: marker },
      }),
    });
    for (const old of list.value)
      await graph(path + "/attachments/" + enc(old.id), { method: "DELETE" });
    if ((await graph(path + "/attachments")).value.length)
      throw Error("old_draft");
  }
  if (input.plan) {
    const plan = input.plan;
    const replace = (files: any) =>
      rpc("finance_gefen_replace", {
        p_id: plan.id,
        p_plan: plan,
        p_files: files,
      });
    const { account, parts, recipients, previous } = await rpc(
      "finance_gefen_resume",
      {
        p_id: plan.id,
        p_plan: plan,
        p_numbers: input.numbers || [],
      },
    );
    try {
      await verifyOwner(account.outlook_owner_mailbox, recipients);
      const files = [];
      for (const [i, part] of parts.entries()) {
        const group = plan.parts[i];
        const child = {
          ...account,
          id: part.id,
          gefen_source_id: plan.id,
          total_amount: group.amount,
          transaction_account_number: part.number,
          finance_transaction_account_lines:
            account.finance_transaction_account_lines.filter((l: any) =>
              group.lines.includes(l.id),
            ),
        };
        if (
          child.finance_transaction_account_lines.length !== group.lines.length
        )
          throw Error("stale_plan");
        await d.attachActivityTypes(child, admin);
        for (const line of child.finance_transaction_account_lines)
          line.gefen_number_snapshot = group.program;
        const pdf = await d.buildPdf(child),
          hash = await d.pdfHash(pdf);
        const filename =
          "חשבון עסקה " + part.number + " - גפן " + group.program + ".pdf";
        const storageName =
          filename.slice(0, -4) + " - " + part.id + "-" + hash + ".pdf";
        const path =
          "/drives/" +
          enc(drive) +
          "/items/" +
          enc(folder) +
          ":/" +
          enc(storageName);
        const upload = await d.fetch(
          "https://graph.microsoft.com/v1.0" +
            path +
            ":/content?@microsoft.graph.conflictBehavior=fail",
          {
            method: "PUT",
            headers: { ...headers, "Content-Type": "application/pdf" },
            body: pdf,
          },
        );
        if (!upload.ok && upload.status !== 409) throw Error("pdf");
        const item = upload.ok
          ? await upload.json()
          : await d.graph(access, path);
        if (!item.id || !item.webUrl || item.name !== storageName)
          throw Error("pdf");
        await download(item.id, hash);
        files.push({
          id: part.id,
          filename,
          drive,
          folder,
          hash,
          item: item.id,
          url: item.webUrl,
        });
      }
      const originals = previous || [account];
      const handled = new Set();
      for (const original of originals) {
        if (
          original.outlook_message_id &&
          handled.has(original.outlook_message_id)
        )
          continue;
        await retire(original, originals);
        handled.add(original.outlook_message_id);
      }
      await replace(files);
      return { documents: files.length };
    } finally {
      await admin.rpc("release_finance_dispatch", {
        p_account_id: plan.id,
        p_token: lease,
      });
    }
  }
  const mail = (action: string, message: string | null = null) =>
    rpc("finance_gefen_mail", {
      p_ids: input.ids,
      p_action: action,
      p_message: message,
    });
  const group = await mail("claim");
  let release = "release";
  try {
    await verifyOwner(group.mailbox, group.recipients);
    const filter =
      "singleValueExtendedProperties/Any(ep: ep/id eq '" +
      property +
      "' and ep/value eq '" +
      group.id +
      "')";
    const found = await graph(
      "/me/messages?$filter=" + enc(filter) + "&$select=id,isDraft&$top=2",
    );
    if (found.value.length > 1 || found["@odata.nextLink"])
      throw Error("uncertain");
    let id = found.value[0]?.id;
    const toRecipients = group.recipients.map((address: string) => ({
      emailAddress: { address },
    }));
    const subject = d.invoiceSubject(
      "תעשיידע | חשבונות עסקה גפ״ן — " + group.docs[0].customer,
      group.docs.map((doc: any) => doc.number),
    );
    if (!id) {
      if (group.started) throw Error("uncertain");
      const attachments = [];
      for (const doc of group.docs) {
        if (doc.drive !== drive) throw Error("pdf");
        attachments.push({
          "@odata.type": "#microsoft.graph.fileAttachment",
          name: doc.name,
          contentType: "application/pdf",
          contentBytes: d.base64(await download(doc.item, doc.hash)),
        });
      }
      const body = JSON.stringify({
        subject,
        body: {
          contentType: "Text",
          content:
            "שלום רב,\n" + introduction + "\n" +
            group.docs
              .map(
                (x: any) =>
                  x.number +
                  " — " +
                  (
                    {
                      paid: "שולם",
                      partially_paid: "שולם חלקית",
                      awaiting_payment: "ממתין לתשלום",
                    } as any
                  )[x.status],
              )
              .join("\n") +
            "\nבברכה,\nתעשיידע",
        },
        singleValueExtendedProperties: [{ id: property, value: group.id }],
        toRecipients,
        attachments,
      });
      if (new TextEncoder().encode(body).length >= 4 * 1024 * 1024)
        throw Error("size");
      await mail("intent");
      try {
        id = (await graph("/me/messages", { method: "POST", body })).id;
      } catch (e: any) {
        if (e.status >= 400 && e.status < 500 && ![408, 429].includes(e.status))
          release = "rejected";
        throw e;
      }
    }
    if (!id) throw Error("uncertain");
    const path = "/me/messages/" + enc(id);
    const msg = await graph(
      path + "?$select=isDraft,toRecipients,ccRecipients,bccRecipients,subject,body",
    );
    const normalized = (items: any[]) =>
      items
        .map((x) => x.emailAddress.address.toLowerCase())
        .sort()
        .join(";");
    if (
      !msg.isDraft ||
      normalized(msg.toRecipients) !== normalized(toRecipients) ||
      msg.ccRecipients?.length ||
      msg.bccRecipients?.length
    )
      throw Error("uncertain");
    await verifyFiles(path, group.docs);
    await cleanCopy(path, msg, subject);
    await mail("done", id);
    return { drafts: 1 };
  } catch (error) {
    await mail(release);
    throw error;
  }
}
