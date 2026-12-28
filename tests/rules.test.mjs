// What Claude may call: the gateway rules made from grants, settings and the tool catalog.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { autoClass, rules } from "../mcp_gateway/switch.mjs";
import { allowed, bug } from "./helpers.mjs";

const NOW = new Date("2026-03-29T00:45:00Z");
const END = "2026-03-29T01:15:00Z"; // in between, Europe changes to summer time
const EARLIER = "2026-03-29T00:44:59Z";
const ADDON_TOOLS = ["ha_set_addon_options", "ha_stop_addon", "ha_restart_addon", "ha_uninstall_addon", "ha_update_addon",
  "ha_install_addon", "ha_start_addon", "ha_add_repository", "ha_get_addon_options", "ha_addon_info"];
const TOOLS = {
  notes: [{ name: "list_notes" }, { name: "write_note" }, { name: "delete_note" }, { name: "frobnicate" }],
  music: [{ name: "get_song" }, { name: "play" }],
};

// Rules for the servers notes and music, as a function: may("notes:write_note")
function gateway(state = {}, { tools = TOOLS, servers = ["notes", "music"], now = NOW } = {}) {
  const r = rules({ modes: {}, grants: {}, ssh: {}, classes: {}, hosts: [], ...state }, { tools }, servers, now);
  const may = (call, at = now) => allowed(r, call, { at: new Date(at) });
  return Object.assign(may, { rules: r });
}

describe("without a grant", () => {
  test("a server's tools may only read", () => {
    const may = gateway();
    for (const call of ["notes:list_notes", "music:get_song"]) assert.ok(may(call), call);
    for (const call of ["notes:write_note", "notes:delete_note", "notes:frobnicate", "music:play"]) assert.ok(!may(call), call);
  });

  test("tools and servers the gateway does not know are refused", () => {
    const may = gateway();
    for (const call of ["notes:list_everything", "music:list_notes", "other:list_notes", "other:get_song"]) assert.ok(!may(call), call);
  });

  test("the tool list is always shown", () => {
    assert.ok(allowed(gateway().rules, null, { method: "tools/list" }));
  });

  test("Home Assistant is open, except for the add-on tools", () => {
    const may = gateway();
    assert.ok(may("homeassistant:ha_get_entity_state") && may("homeassistant:ha_call_service"));
    for (const tool of ADDON_TOOLS) assert.ok(!may(`homeassistant:${tool}`), tool);
  });

  test("SSH only lists the hosts", () => {
    const may = gateway();
    assert.ok(may("ssh:hosts"));
    assert.ok(!may("ssh:exec"));
  });
});

describe("a grant", () => {
  test("opens writing for its server and nothing else", () => {
    const may = gateway({ grants: { notes: END } });
    for (const tool of ["list_notes", "write_note", "delete_note", "frobnicate", "tool_added_today"]) assert.ok(may(`notes:${tool}`), tool);
    for (const call of ["music:play", "homeassistant:ha_stop_addon", "ssh:exec", "other:write_note"]) assert.ok(!may(call), call);
  });

  test("ends on time although nobody writes new rules", () => {
    const may = gateway({ grants: { notes: END, addons: END }, ssh: { pve: END } });
    for (const call of ["notes:write_note", "homeassistant:ha_stop_addon", "ssh:exec"]) {
      assert.ok(may(call, "2026-03-29T01:14:59.999Z"), call);
      for (const late of [END, "2026-03-29T01:15:01Z", "2026-03-30T00:45:00Z"]) assert.ok(!may(call, late), `${call} at ${late}`);
    }
    assert.ok(may("notes:list_notes", END), "reading goes on");
  });

  test("that ran out leaves no rule behind", () => {
    assert.deepEqual(gateway({ grants: { notes: EARLIER, addons: EARLIER }, ssh: { pve: EARLIER } }).rules, gateway().rules);
  });

  test("for the add-ons opens these tools only", () => {
    const may = gateway({ grants: { addons: END } });
    for (const tool of ADDON_TOOLS) assert.ok(may(`homeassistant:${tool}`), tool);
    for (const call of ["notes:write_note", "music:play", "ssh:exec"]) assert.ok(!may(call), call);
  });

  test("for root on several hosts lasts until the last one ends", () => {
    const later = "2026-03-29T08:45:00Z";
    for (const ssh of [{ a: later, b: END, c: EARLIER }, { c: EARLIER, b: END, a: later }]) {
      const may = gateway({ ssh });
      assert.ok(may("ssh:exec", "2026-03-29T08:44:59Z"));
      assert.ok(!may("ssh:exec", later));
    }
    assert.ok(!gateway({ ssh: { a: END } })("notes:write_note"));
  });
});

describe("settings made by hand", () => {
  const classes = { notes: { delete_note: "gesperrt", list_notes: "gesperrt", write_note: "lesen" }, music: { get_song: "schreiben" } };

  test("a blocked tool stays blocked during a grant", () => {
    for (const may of [gateway({ classes }), gateway({ classes, grants: { notes: END } })]) {
      assert.ok(!may("notes:delete_note") && !may("notes:list_notes"));
    }
    assert.ok(gateway({ classes, grants: { notes: END } })("notes:frobnicate"));
  });

  test("reading and writing win over the guess", () => {
    const may = gateway({ classes });
    assert.ok(may("notes:write_note"));
    assert.ok(!may("music:get_song"));
    assert.ok(gateway({ classes, grants: { music: END } })("music:get_song"));
  });

  test("they also count for a tool the catalog does not know yet", () => {
    const state = { classes: { notes: { peek: "lesen", wipe: "gesperrt" } } };
    assert.ok(gateway(state, { tools: {} })("notes:peek"));
    assert.ok(!gateway({ ...state, grants: { notes: END } }, { tools: {} })("notes:wipe"));
  });

  test("a blocked tool stays blocked on a server that is always open", () => {
    const may = gateway({ classes, modes: { notes: "frei" } });
    assert.ok(!may("notes:delete_note") && !may("notes:list_notes"));
    assert.ok(may("notes:write_note") && may("notes:frobnicate"));
  });

  test("„immer frei“ opens one server for good", () => {
    const may = gateway({ modes: { notes: "frei" } });
    assert.ok(may("notes:delete_note") && may("notes:delete_note", "2036-01-01T00:00:00Z"));
    for (const call of ["music:play", "homeassistant:ha_stop_addon", "ssh:exec"]) assert.ok(!may(call), call);
  });
});

describe("the guess whether a tool reads", () => {
  const guess = (name, more = {}) => autoClass({ name, ro: null, ...more })[0];

  test("the server's readOnlyHint decides", () => {
    assert.equal(guess("delete_all", { ro: true }), "lesen");
    assert.equal(guess("get_token", { ro: false }), "schreiben");
  });

  test("without it names that read are open", () => {
    for (const name of ["get_note", "list", "search_files", "read_file", "describe_table", "whoami", "note_list", "server_status", "vm_info", "disk_usage"]) {
      assert.equal(guess(name), "lesen", name);
    }
  });

  test("a word that writes or the server's destructiveHint wins over a name that looks like reading", () => {
    for (const name of ["delete_history", "update_config", "restore_config", "clear_logs", "set_static_ip", "docs_delete", "find_and_replace", "test_fire_webhook"]) {
      assert.equal(guess(name), "schreiben", name);
    }
    assert.equal(guess("get_and_forget", { destructive: true }), "schreiben");
    assert.equal(guess("get_settings", { destructive: false }), "lesen");
  });

  test("everything else counts as writing", () => {
    for (const name of ["write_note", "delete_note", "create", "move_file", "run_query", "listen", "getaway", "forget_note", "set_info_text", "", "GET_NOTE"]) {
      assert.equal(guess(name), "schreiben", name);
    }
  });
});

test("a server cannot break out of its rule with a clever tool name", () => {
  const evil = ['x"] || true || mcp.tool.name in ["y', 'x" || "" == "', "x\\", 'x\\"]) || (true', "a\nb", "a\u2028b", "] || true || [", "${1}"];
  const tools = { notes: evil.map((name) => ({ name, ro: true })), music: TOOLS.music };
  for (const state of [{}, { classes: { notes: { [evil[0]]: "gesperrt" } }, grants: { notes: END } }]) {
    const may = gateway(state, { tools });
    for (const call of ["music:play", "homeassistant:ha_stop_addon", "ssh:exec"]) assert.ok(!may(call), call);
  }
  for (const name of evil) assert.ok(gateway({}, { tools })(`notes:${name}`), JSON.stringify(name));
  assert.ok(!gateway({}, { tools })("notes:write_note"));
});
