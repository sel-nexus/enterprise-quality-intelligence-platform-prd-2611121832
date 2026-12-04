import { it, expect } from "vitest";
import request from "supertest";
import express from "express";
import { config } from "../src/config";
import { isAllowedOrigin } from "../src/middleware/security";
it("trusts only the nearest proxy and rejects foreign or insecure production origins", async () => {
  const previous = config.NODE_ENV;
  config.NODE_ENV = "production";
  try {
    const app = express(); app.set("trust proxy", 1);
    app.get("/", (req,res) => res.json({ip:req.ip,allowed:isAllowedOrigin(req,req.get("origin") ?? "")}));
    const valid = await request(app).get("/").set("Host","release.example").set("X-Forwarded-Proto","https").set("X-Forwarded-For","203.0.113.5, 198.51.100.8").set("Origin","https://release.example");
    expect(valid.body).toEqual({ip:"198.51.100.8",allowed:true});
    for (const origin of ["https://attacker.example", "https://release.example/path", "https://user@release.example", ""]) {
      const result = await request(app).get("/").set("Host","release.example").set("X-Forwarded-Proto","https").set("Origin",origin);
      expect(result.body.allowed).toBe(false);
    }
    const insecure = await request(app).get("/").set("Host","release.example").set("Origin","https://release.example");
    expect(insecure.body.allowed).toBe(false);
  } finally {config.NODE_ENV=previous;}
});
