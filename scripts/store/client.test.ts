import { describe, expect, test } from "bun:test";
import { createServer } from "node:http";
import {
  brotliCompressSync,
  deflateSync,
  gzipSync,
  zstdCompressSync,
} from "node:zlib";
import {
  assertReadOnlyJob,
  type FetchLike,
  isFailureStatus,
  StoreApiError,
  StoreClient,
  type StoreClientOptions,
  StoreReadOnlyError,
  waitForIngestion,
} from "./client";

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
  decompress: boolean | undefined;
}

const SECRET = "s3cr3t-value";
const TOKEN_URL = "https://login.example/tenant-1/oauth2/token";
const BASE = "https://api.example/v1.0/my";

function setup(
  handler: (call: Call) => Response | Promise<Response>,
  extra: Partial<StoreClientOptions> = {},
) {
  const calls: Call[] = [];
  const fetchFn: FetchLike = async (input, init) => {
    const call: Call = {
      url: input,
      method: init?.method ?? "GET",
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: init?.body,
      decompress: init?.decompress,
    };
    calls.push(call);
    return handler(call);
  };
  const client = new StoreClient({
    fetch: fetchFn,
    tenantId: "tenant-1",
    clientId: "client-1",
    clientSecret: SECRET,
    appId: "9P35BW61FN4W",
    baseUrl: BASE,
    tokenUrl: TOKEN_URL,
    ...extra,
  });
  return { client, calls };
}

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status });

function route(call: Call): Response {
  return call.url === TOKEN_URL
    ? json({ access_token: "tok-1" })
    : json({ ok: true });
}

describe("認証", () => {
  test("クライアント資格情報でトークンを取り、API には Bearer で渡す", async () => {
    const { client, calls } = setup(route);
    await client.getApplication();

    const token = calls[0] as Call;
    expect(token.method).toBe("POST");
    expect(token.headers["Content-Type"]).toBe(
      "application/x-www-form-urlencoded",
    );
    const form = new URLSearchParams(token.body as string);
    expect(form.get("grant_type")).toBe("client_credentials");
    expect(form.get("client_id")).toBe("client-1");
    expect(form.get("resource")).toBe("https://manage.devcenter.microsoft.com");

    const api = calls[1] as Call;
    expect(api.url).toBe(`${BASE}/applications/9P35BW61FN4W`);
    expect(api.headers.Authorization).toBe("Bearer tok-1");
  });

  test("トークンは 1 回だけ取得して使い回す", async () => {
    const { client, calls } = setup(route);
    await client.getApplication();
    await client.getSubmission("s1");
    expect(calls.filter((c) => c.url === TOKEN_URL)).toHaveLength(1);
  });

  test("トークンの取得に失敗しても、シークレットをメッセージに出さない", async () => {
    const { client } = setup(() =>
      json(
        {
          error: "invalid_client",
          error_description: "AADSTS7000215: bad secret\r\nTrace ID: x",
        },
        401,
      ),
    );
    const error = await client.getApplication().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(StoreApiError);
    const message = (error as Error).message;
    expect(message).toContain("HTTP 401");
    expect(message).toContain("invalid_client");
    expect(message).toContain("AADSTS7000215");
    expect(message).not.toContain(SECRET);
    expect(message).not.toContain("Trace ID");
  });
});

describe("申請の呼び出し", () => {
  test.each([
    [
      "getApplication",
      (c: StoreClient) => c.getApplication(),
      "GET",
      "applications/9P35BW61FN4W",
    ],
    [
      "getSubmission",
      (c: StoreClient) => c.getSubmission("s1"),
      "GET",
      "applications/9P35BW61FN4W/submissions/s1",
    ],
    [
      "createSubmission",
      (c: StoreClient) => c.createSubmission(),
      "POST",
      "applications/9P35BW61FN4W/submissions",
    ],
    [
      "commit",
      (c: StoreClient) => c.commit("s1"),
      "POST",
      "applications/9P35BW61FN4W/submissions/s1/commit",
    ],
    [
      "getStatus",
      (c: StoreClient) => c.getStatus("s1"),
      "GET",
      "applications/9P35BW61FN4W/submissions/s1/status",
    ],
  ])("%s", async (_name, call, method, path) => {
    const { client, calls } = setup(route);
    await call(client);
    const api = calls[1] as Call;
    expect(api.method).toBe(method);
    expect(api.url).toBe(`${BASE}/${path}`);
  });

  test("更新は申請の JSON 全体を PUT する", async () => {
    const { client, calls } = setup(route);
    await client.updateSubmission({
      id: "s1",
      targetPublishMode: "Manual",
      listings: {},
      applicationPackages: [],
    });
    const api = calls[1] as Call;
    expect(api.method).toBe("PUT");
    expect(api.url).toBe(`${BASE}/applications/9P35BW61FN4W/submissions/s1`);
    expect(JSON.parse(api.body as string).targetPublishMode).toBe("Manual");
  });

  test("エラーには、状態コードと相関 ID と経路を含め、トークンは含めない", async () => {
    const { client } = setup((call) =>
      call.url === TOKEN_URL
        ? json({ access_token: "tok-1" })
        : new Response("bad request body", {
            status: 400,
            headers: { "MS-CV": "cv123" },
          }),
    );
    const error = await client.createSubmission().catch((e: unknown) => e);
    const message = (error as Error).message;
    expect(message).toContain("POST applications/9P35BW61FN4W/submissions");
    expect(message).toContain("HTTP 400");
    expect(message).toContain("cv123");
    expect(message).toContain("bad request body");
    expect(message).not.toContain("tok-1");
  });
});

describe("ZIP のアップロード", () => {
  const SAS = "https://blob.example/container/file?sv=1&sig=SUPER-SECRET-SIG";

  test("SAS URL へ BlockBlob として PUT する", async () => {
    const { client, calls } = setup(() => new Response(null, { status: 201 }));
    await client.uploadZip(SAS, new Uint8Array([80, 75]));
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(SAS);
    expect(calls[0]?.method).toBe("PUT");
    expect(calls[0]?.headers["x-ms-blob-type"]).toBe("BlockBlob");
  });

  test("失敗したときのメッセージに、署名つきの URL を含めない", async () => {
    const { client } = setup(() => new Response("denied", { status: 403 }));
    const error = await client
      .uploadZip(SAS, new Uint8Array(1))
      .catch((e: unknown) => e);
    expect((error as Error).message).toContain("HTTP 403");
    expect((error as Error).message).not.toContain("SUPER-SECRET-SIG");
  });
});

describe("呼び出しの記録（trace）", () => {
  /** 呼ぶたびに 25 ms 進む時計。所要時間が決まった値になる。 */
  const clock = () => {
    let time = 1_000;
    return () => {
      time += 25;
      return time;
    };
  };

  test("API の呼び出しごとに、メソッド、パス、状態コード、所要時間、相関 ID を残す", async () => {
    const lines: string[] = [];
    const { client } = setup(
      (call) =>
        call.url === TOKEN_URL
          ? json({ access_token: "tok-1" })
          : new Response(JSON.stringify({ ok: true }), {
              status: 200,
              headers: { "MS-CV": "cv-1", "x-ms-request-id": "req-1" },
            }),
      { trace: (line) => lines.push(line), now: clock() },
    );
    await client.getApplication();
    await client.getSubmission("s1");

    expect(lines).toEqual([
      "POST トークン エンドポイント（Azure AD） → HTTP 200（25 ms）",
      "GET applications/9P35BW61FN4W → HTTP 200（25 ms、MS-CV=cv-1, x-ms-request-id=req-1）",
      "GET applications/9P35BW61FN4W/submissions/s1 → HTTP 200（25 ms、MS-CV=cv-1, x-ms-request-id=req-1）",
    ]);
  });

  test("記録に、シークレット、トークン、テナント ID を含めない", async () => {
    const lines: string[] = [];
    const { client } = setup(route, { trace: (line) => lines.push(line) });
    await client.getApplication();
    const all = lines.join("\n");
    expect(all).not.toContain(SECRET);
    expect(all).not.toContain("tok-1");
    expect(all).not.toContain("tenant-1");
  });

  test("失敗した呼び出しも、状態コードを記録する", async () => {
    const lines: string[] = [];
    const { client } = setup(
      (call) =>
        call.url === TOKEN_URL
          ? json({ access_token: "tok-1" })
          : new Response("bad", { status: 400, headers: { "MS-CV": "cv-9" } }),
      { trace: (line) => lines.push(line) },
    );
    await client.createSubmission().catch(() => {});
    expect(lines.at(-1)).toContain(
      "POST applications/9P35BW61FN4W/submissions → HTTP 400",
    );
    expect(lines.at(-1)).toContain("MS-CV=cv-9");
  });

  test("ZIP のアップロードを記録し、署名つき URL は含めない", async () => {
    const lines: string[] = [];
    const sas = "https://blob.example/c/f?sv=1&sig=SUPER-SECRET-SIG";
    const { client } = setup(() => new Response(null, { status: 201 }), {
      trace: (line) => lines.push(line),
    });
    await client.uploadZip(sas, new Uint8Array(3));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("ZIP のアップロード（3 バイト");
    expect(lines[0]).toContain("HTTP 201");
    expect(lines[0]).not.toContain("SUPER-SECRET-SIG");
    expect(lines[0]).not.toContain("blob.example");
  });

  test("trace を渡さなくても動く", async () => {
    const { client } = setup(route);
    expect(await client.getApplication()).toBeDefined();
  });
});

describe("StoreApiError の詳細（失敗の調査用）", () => {
  test("API のエラーは、応答の本文と相関 ID を持つ", async () => {
    const { client } = setup((call) =>
      call.url === TOKEN_URL
        ? json({ access_token: "tok-1" })
        : new Response('{"code":"InvalidParameterValue"}', {
            status: 400,
            headers: { "MS-CV": "cv-7", "request-id": "r-7" },
          }),
    );
    const error = (await client
      .updateSubmission({
        id: "s1",
        targetPublishMode: "Manual",
        listings: {},
        applicationPackages: [],
      })
      .catch((e: unknown) => e)) as StoreApiError;
    expect(error).toBeInstanceOf(StoreApiError);
    expect(error.httpStatus).toBe(400);
    expect(error.responseBody).toBe('{"code":"InvalidParameterValue"}');
    expect(error.correlation).toBe("MS-CV=cv-7, request-id=r-7");
  });

  test("相関 ID が無い応答は、メッセージに「相関 ID なし」と書く", async () => {
    const { client } = setup((call) =>
      call.url === TOKEN_URL
        ? json({ access_token: "tok-1" })
        : new Response("x", { status: 500 }),
    );
    const error = (await client
      .getApplication()
      .catch((e: unknown) => e)) as StoreApiError;
    expect(error.message).toContain("相関 ID なし");
    expect(error.correlation).toBe("");
  });

  test("ZIP のアップロードの失敗も、本文と相関 ID を持つ（署名つき URL は含めない）", async () => {
    const { client } = setup(
      () =>
        new Response("<Error><Code>AuthenticationFailed</Code></Error>", {
          status: 403,
          headers: { "x-ms-request-id": "blob-1" },
        }),
    );
    const error = (await client
      .uploadZip(
        "https://blob.example/f?sig=SUPER-SECRET-SIG",
        new Uint8Array(1),
      )
      .catch((e: unknown) => e)) as StoreApiError;
    expect(error.responseBody).toContain("AuthenticationFailed");
    expect(error.correlation).toBe("x-ms-request-id=blob-1");
    expect(error.message).not.toContain("SUPER-SECRET-SIG");
  });
});

describe("エラーの本文に秘密値が含まれる場合（発生源で取り除く）", () => {
  const SIG = "SIGNATURE-VALUE-9z";

  test("API のエラー: 本文に、トークン、シークレット、テナント ID、クライアント ID、署名があっても、メッセージと本文から取り除く", async () => {
    const { client } = setup((call) =>
      call.url === TOKEN_URL
        ? json({ access_token: "tok-abcdef" })
        : new Response(
            `denied tok-abcdef secret=${SECRET} tenant tenant-1 client client-1 https://blob/x?sv=1&sig=${SIG} Bearer abc.def`,
            { status: 401 },
          ),
    );
    const error = (await client
      .getApplication()
      .catch((e: unknown) => e)) as StoreApiError;
    for (const text of [error.message, error.responseBody ?? ""]) {
      expect(text).not.toContain("tok-abcdef");
      expect(text).not.toContain(SECRET);
      expect(text).not.toContain("tenant-1");
      expect(text).not.toContain("client-1");
      expect(text).not.toContain(SIG);
      expect(text).not.toContain("abc.def");
      expect(text).toContain("denied");
    }
    expect(error.httpStatus).toBe(401);
  });

  test("トークンの取得の失敗: 説明に、シークレットとテナント ID があっても、メッセージから取り除く", async () => {
    const { client } = setup(() =>
      json(
        {
          error: "invalid_client",
          error_description: `AADSTS7000215: bad ${SECRET} for tenant-1\r\nTrace ID: x`,
        },
        401,
      ),
    );
    const error = (await client
      .getApplication()
      .catch((e: unknown) => e)) as StoreApiError;
    expect(error.message).toContain("invalid_client");
    expect(error.message).not.toContain(SECRET);
    expect(error.message).not.toContain("tenant-1");
  });

  test("ZIP のアップロードの失敗: 本文の署名を取り除く", async () => {
    const { client } = setup(
      () =>
        new Response(`<Error><Message>sig=${SIG} mismatch</Message></Error>`, {
          status: 403,
        }),
    );
    const error = (await client
      .uploadZip("https://blob.example/f?sig=URLSIG", new Uint8Array(1))
      .catch((e: unknown) => e)) as StoreApiError;
    expect(error.message).not.toContain(SIG);
    expect(error.responseBody).not.toContain(SIG);
    expect(error.responseBody).toContain("mismatch");
  });
});

describe("isFailureStatus", () => {
  test.each([
    ["CommitFailed", true],
    ["PreProcessingFailed", true],
    ["CertificationFailed", true],
    ["ReleaseFailed", true],
    ["PublishFailed", true],
    ["Canceled", true],
    ["CommitStarted", false],
    ["PreProcessing", false],
    ["Certification", false],
    ["Published", false],
  ])("%s は、失敗を示す状態か: %p", (status, expected) => {
    expect(isFailureStatus(status)).toBe(expected);
  });
});

describe("waitForIngestion", () => {
  /** 呼ぶたびに、次の状態を返す。最後の状態は、以降も返し続ける。 */
  function statuses(
    ...sequence: Array<string | { status: string; statusDetails: unknown }>
  ) {
    let index = 0;
    return {
      getStatus: async () => {
        const item = sequence[Math.min(index++, sequence.length - 1)];
        return typeof item === "string"
          ? { status: item }
          : (item as { status: string; statusDetails: unknown });
      },
      reads: () => index,
    };
  }
  const clock = () => {
    let minute = 0;
    return () => new Date(Date.UTC(2026, 9, 4, 1, minute++, 0));
  };
  const options = (sleeps: number[], maxAttempts = 5) => ({
    sleep: async (ms: number) => {
      sleeps.push(ms);
    },
    intervalMs: 10_000,
    maxAttempts,
    now: clock(),
  });

  test("CommitStarted と PreProcessing を抜けるまで読み、抜けた状態を返す", async () => {
    const sleeps: number[] = [];
    const client = statuses(
      "CommitStarted",
      "PreProcessing",
      "PreProcessing",
      "Certification",
    );
    const result = await waitForIngestion(client, "s1", options(sleeps));
    expect(result.status).toEqual({ status: "Certification" });
    expect(result.timedOut).toBe(false);
    expect(sleeps).toEqual([10_000, 10_000, 10_000]);
  });

  test("読み取るたびに、時刻つきで記録する（タイムライン）", async () => {
    const client = statuses("CommitStarted", "PreProcessing", "Certification");
    const result = await waitForIngestion(client, "s1", options([]));
    expect(result.timeline).toEqual([
      {
        at: "2026-10-04T01:00:00.000Z",
        status: "CommitStarted",
        statusDetails: undefined,
      },
      {
        at: "2026-10-04T01:01:00.000Z",
        status: "PreProcessing",
        statusDetails: undefined,
      },
      {
        at: "2026-10-04T01:02:00.000Z",
        status: "Certification",
        statusDetails: undefined,
      },
    ]);
  });

  test("onStatus を、読み取るたびに呼ぶ", async () => {
    const seen: string[] = [];
    await waitForIngestion(statuses("PreProcessing", "Certification"), "s1", {
      ...options([]),
      onStatus: (entry) => seen.push(entry.status),
    });
    expect(seen).toEqual(["PreProcessing", "Certification"]);
  });

  test("最初から取り込みの途中でなければ、待たない（失敗の状態も、そのまま返す）", async () => {
    const sleeps: number[] = [];
    const details = { errors: [{ code: "X" }] };
    const result = await waitForIngestion(
      statuses({ status: "PreProcessingFailed", statusDetails: details }),
      "s1",
      options(sleeps),
    );
    expect(result.status.status).toBe("PreProcessingFailed");
    expect(result.status.statusDetails).toEqual(details);
    expect(result.timeline[0]?.statusDetails).toEqual(details);
    expect(sleeps).toEqual([]);
  });

  test("上限まで待っても取り込みの途中なら、例外にせず、timedOut で返す（最後の状態と記録つき）", async () => {
    const sleeps: number[] = [];
    const result = await waitForIngestion(
      statuses("PreProcessing"),
      "s1",
      options(sleeps, 3),
    );
    expect(result.timedOut).toBe(true);
    expect(result.status.status).toBe("PreProcessing");
    expect(result.timeline).toHaveLength(3);
    // 最後の読み取りの後は、待たない。
    expect(sleeps).toEqual([10_000, 10_000]);
  });
});

describe("読み取り専用のクライアント（承認なしの store-readonly で使う）", () => {
  test("読み取り（GET と、署名つき URL からの取得）は、できる。書き込みの呼び出しは、トークンの取得も含めて、していない", async () => {
    const { client, calls } = setup(route, { readOnly: true });

    await client.getApplication();
    await client.getSubmission("sub-1");
    await client.getStatus("sub-1");
    await client.get("ScheduledDataset");
    await client.downloadText("https://blob.example/report.csv?sig=1");

    const apiCalls = calls.filter((c) => c.url !== TOKEN_URL);
    expect(apiCalls.map((c) => c.method)).toEqual([
      "GET",
      "GET",
      "GET",
      "GET",
      "GET",
    ]);
  });

  test.each([
    {
      name: "post",
      call: (c: StoreClient) => c.post("ScheduledReport", { a: 1 }),
    },
    {
      name: "createSubmission",
      call: (c: StoreClient) => c.createSubmission(),
    },
    {
      name: "updateSubmission",
      call: (c: StoreClient) =>
        c.updateSubmission({ id: "sub-1" } as unknown as Parameters<
          StoreClient["updateSubmission"]
        >[0]),
    },
    { name: "commit", call: (c: StoreClient) => c.commit("sub-1") },
    {
      name: "uploadZip",
      call: (c: StoreClient) =>
        c.uploadZip("https://blob.example/up?sig=1", new Uint8Array([1])),
    },
  ])(
    "書き込み $name は、何も送らずに拒否する（トークンの取得もしない）",
    async ({ call }) => {
      const { client, calls } = setup(route, { readOnly: true });
      await expect(call(client)).rejects.toBeInstanceOf(StoreReadOnlyError);
      expect(calls).toHaveLength(0);
    },
  );

  test("読み取り専用を指定しなければ、書き込みはできる（既存の動き）", async () => {
    const { client, calls } = setup(route);
    await client.post("ScheduledReport", { a: 1 });
    expect(calls.some((c) => c.method === "POST" && c.url !== TOKEN_URL)).toBe(
      true,
    );
  });
});

describe("assertReadOnlyJob（承認のない読み取り専用のジョブの取り違えを止める）", () => {
  const READ = ["datasets", "usage-status"];

  test.each([
    {
      name: "読み取り専用のジョブで、読み取りのモード",
      job: true,
      mode: "datasets",
      ok: true,
    },
    {
      name: "読み取り専用のジョブで、書き込みのモード",
      job: true,
      mode: "usage-schedule",
      ok: false,
    },
    {
      name: "書き込みのジョブ（--read-only なし）は、どのモードも通す",
      job: false,
      mode: "usage-schedule",
      ok: true,
    },
  ])("$name", ({ job, mode, ok }) => {
    const run = () => assertReadOnlyJob(job, mode, READ);
    if (ok) expect(run).not.toThrow();
    else
      expect(run).toThrow(
        "承認のない読み取り専用のジョブでは、mode=usage-schedule",
      );
  });
});

describe("レポートのダウンロード（downloadText）", () => {
  const SAS =
    "https://blob.example/reports/daily.csv?sv=1&sig=SUPER-SECRET-SIG";
  const SAMPLE_CSV =
    "Date,PackageVersion,DailySessionCount\n" +
    "2026-10-01,0.2.0,10\n".repeat(2_000);

  const toBody = (buf: Uint8Array): Uint8Array<ArrayBuffer> =>
    new Uint8Array(buf);

  test("decompress: false と Accept-Encoding を渡して取得し、trace に署名つき URL を出さない", async () => {
    const lines: string[] = [];
    const { client, calls } = setup(
      () => new Response("Date,DailySessionCount\n2026-10-01,3\n"),
      { trace: (line) => lines.push(line) },
    );

    const text = await client.downloadText(SAS);

    expect(text).toBe("Date,DailySessionCount\n2026-10-01,3\n");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.decompress).toBe(false);
    expect(calls[0]?.headers["Accept-Encoding"]).toBe("gzip, br, zstd");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("GET レポートのダウンロード");
    expect(lines[0]).not.toContain("SUPER-SECRET-SIG");
    expect(lines[0]).not.toContain("blob.example");
  });

  test("Content-Encoding が identity の応答はそのままテキストとして返す", async () => {
    const { client } = setup(
      () =>
        new Response("日本語,値\nテスト,42\n", {
          headers: { "Content-Encoding": "identity" },
        }),
    );

    expect(await client.downloadText(SAS)).toBe("日本語,値\nテスト,42\n");
  });

  test.each([
    { header: "gzip", compress: (s: string) => gzipSync(s) },
    { header: "x-gzip", compress: (s: string) => gzipSync(s) },
    { header: "GZIP", compress: (s: string) => gzipSync(s) },
    { header: "deflate", compress: (s: string) => deflateSync(s) },
    { header: "br", compress: (s: string) => brotliCompressSync(s) },
    { header: "zstd", compress: (s: string) => zstdCompressSync(s) },
  ])(
    "正常な $header 応答を元のテキストへ展開する",
    async ({ header, compress }) => {
      const original = `見出し,説明\n${SAMPLE_CSV}`;
      const { client } = setup(
        () =>
          new Response(toBody(compress(original)), {
            headers: { "Content-Encoding": header },
          }),
      );

      expect(await client.downloadText(SAS)).toBe(original);
    },
  );

  test("複数の Content-Encoding（gzip, br）を適用と逆順に展開する", async () => {
    const doubleCompressed = brotliCompressSync(gzipSync(SAMPLE_CSV));
    const { client } = setup(
      () =>
        new Response(toBody(doubleCompressed), {
          headers: { "Content-Encoding": " gzip , br " },
        }),
    );

    expect(await client.downloadText(SAS)).toBe(SAMPLE_CSV);
  });

  test("CRC が壊れた gzip 本文は、相関 ID と cause を付けたエラーになる", async () => {
    const corrupted = Buffer.from(gzipSync(SAMPLE_CSV));
    corrupted[corrupted.length - 5] =
      (corrupted[corrupted.length - 5] ?? 0) ^ 0xff;
    const { client } = setup(
      () =>
        new Response(toBody(corrupted), {
          headers: {
            "Content-Encoding": "gzip",
            "x-ms-request-id": "blob-crc-1",
          },
        }),
    );

    const error = await client.downloadText(SAS).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    const message = (error as Error).message;
    expect(message).toContain("レポートのダウンロードの展開に失敗しました");
    expect(message).toContain("x-ms-request-id=blob-crc-1");
    expect(message).not.toContain("SUPER-SECRET-SIG");
    expect((error as Error).cause).toBeInstanceOf(Error);
  });

  test("Content-Encoding が gzip で本文が空（null）の応答は、相関 ID なしの文脈つきエラーになる", async () => {
    const { client } = setup(
      () =>
        new Response(null, {
          status: 200,
          headers: { "Content-Encoding": "gzip" },
        }),
    );

    const error = await client.downloadText(SAS).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    const message = (error as Error).message;
    expect(message).toContain("レポートのダウンロードの展開に失敗しました");
    expect(message).toContain("相関 ID なし");
    expect(message).toContain("unexpected end of file");
    expect((error as Error).cause).toBeInstanceOf(Error);
  });

  test.each(["compress", "toString"])(
    "未対応の Content-Encoding（%s）は明示的にエラーにする",
    async (encoding) => {
      const { client } = setup(
        () =>
          new Response(new Uint8Array([1, 2, 3]), {
            headers: { "Content-Encoding": encoding },
          }),
      );

      await expect(client.downloadText(SAS)).rejects.toThrow(
        `未対応の Content-Encoding です: ${encoding.toLowerCase()}`,
      );
    },
  );

  test("HTTP エラー応答が gzip 圧縮されていても、本文を展開して秘密値を取り除いた StoreApiError にする", async () => {
    const errorXml =
      "<Error><Message>sig=INLINE-SIG-99 expired</Message></Error>";
    const { client } = setup(
      () =>
        new Response(toBody(gzipSync(errorXml)), {
          status: 403,
          headers: {
            "Content-Encoding": "gzip",
            "x-ms-request-id": "blob-err-1",
          },
        }),
    );

    const error = (await client
      .downloadText(SAS)
      .catch((e: unknown) => e)) as StoreApiError;
    expect(error).toBeInstanceOf(StoreApiError);
    expect(error.httpStatus).toBe(403);
    expect(error.correlation).toBe("x-ms-request-id=blob-err-1");
    expect(error.responseBody).toContain("expired");
    expect(error.responseBody).not.toContain("INLINE-SIG-99");
    expect(error.message).not.toContain("SUPER-SECRET-SIG");
  });

  test("HTTP エラー応答の圧縮本文が壊れていても、元の StoreApiError を落とさず伝える", async () => {
    const truncated = gzipSync("server error details").subarray(0, 10);
    const { client } = setup(
      () =>
        new Response(toBody(truncated), {
          status: 502,
          headers: {
            "Content-Encoding": "gzip",
            "x-ms-request-id": "blob-err-2",
          },
        }),
    );

    const error = (await client
      .downloadText(SAS)
      .catch((e: unknown) => e)) as StoreApiError;
    expect(error).toBeInstanceOf(StoreApiError);
    expect(error.httpStatus).toBe(502);
    expect(error.correlation).toBe("x-ms-request-id=blob-err-2");
    expect(error.responseBody).toBe("");
  });

  describe("実 HTTP 通信（Bun の fetch が途中で切れた圧縮本文を成功扱いにしないことの回帰）", () => {
    test.each([
      { encoding: "gzip", compress: (s: string) => gzipSync(s) },
      { encoding: "deflate", compress: (s: string) => deflateSync(s) },
      { encoding: "br", compress: (s: string) => brotliCompressSync(s) },
      { encoding: "zstd", compress: (s: string) => zstdCompressSync(s) },
    ])(
      "$encoding: 完全な本文は展開でき、Content-Length 一致で途中で切れた本文はエラーになる",
      async ({ encoding, compress }) => {
        const full = compress(SAMPLE_CSV);
        const truncated = full.subarray(0, Math.floor(full.length / 2));

        // テスト環境の preload（happy-dom）が globalThis.fetch / Response を差し替えるため、
        // node:http サーバーと Bun.fetch で本番と同じ Bun の HTTP 実装を直接検証する。
        const server = createServer((req, res) => {
          const path = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
          const body = path === "/full" ? full : truncated;
          res.writeHead(200, {
            "Content-Encoding": encoding,
            "Content-Length": String(body.length),
            "x-ms-request-id": `req-${encoding}`,
          });
          res.end(body);
        });
        await new Promise<void>((resolve) =>
          server.listen(0, "127.0.0.1", resolve),
        );
        const { port } = server.address() as { port: number };
        const origin = `http://127.0.0.1:${port}`;

        try {
          const client = new StoreClient({
            fetch: (input, init) => Bun.fetch(input, init),
            tenantId: "tenant-1",
            clientId: "client-1",
            clientSecret: SECRET,
            appId: "9P35BW61FN4W",
            readOnly: true,
          });

          const okText = await client.downloadText(
            `${origin}/full?sig=SUPER-SECRET-SIG`,
          );
          expect(okText).toBe(SAMPLE_CSV);

          const error = await client
            .downloadText(`${origin}/truncated?sig=SUPER-SECRET-SIG`)
            .catch((e: unknown) => e);
          expect(error).toBeInstanceOf(Error);
          const message = (error as Error).message;
          expect(message).toContain(
            "レポートのダウンロードの展開に失敗しました",
          );
          expect(message).toContain(`x-ms-request-id=req-${encoding}`);
          expect(message).toContain("unexpected end of file");
          expect(message).not.toContain("SUPER-SECRET-SIG");
          expect((error as Error).cause).toBeInstanceOf(Error);
        } finally {
          server.closeAllConnections();
          await new Promise<void>((resolve) => server.close(() => resolve()));
        }
      },
    );
  });
});
