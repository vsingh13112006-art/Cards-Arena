import assert from "node:assert/strict";
import test from "node:test";
import { RoomError, RoomManager } from "./room-manager.js";
test("create room and assign host",()=>{const m=new RoomManager();const r=m.create("a","s1",2);assert.equal(r.hostUserId,"a");assert.equal(r.players[0].seat,0);});
test("join, reject duplicate and enforce capacity",()=>{const m=new RoomManager();const r=m.create("a","s1",2);m.join(r.code,"b","s2");assert.throws(()=>m.join(r.code,"b","s3"),e=>e instanceof RoomError&&e.code==="ALREADY_IN_ROOM");assert.throws(()=>m.join(r.code,"c","s4"),e=>e instanceof RoomError&&e.code==="ROOM_FULL");});
test("protect room reads and transfer host",()=>{const m=new RoomManager();const r=m.create("a","s1");m.join(r.code,"b","s2");assert.throws(()=>m.getForUser(r.code,"x"),e=>e instanceof RoomError&&e.code==="NOT_ROOM_MEMBER");assert.equal(m.leave(r.code,"a")?.hostUserId,"b");});
test("remove disconnected members and delete empty rooms",()=>{const m=new RoomManager();const r=m.create("a","s1");m.join(r.code,"b","s2");m.leaveBySocket("s1");assert.equal(m.getForUser(r.code,"b").players.length,1);m.leaveBySocket("s2");assert.throws(()=>m.getForUser(r.code,"b"),e=>e instanceof RoomError&&e.code==="ROOM_NOT_FOUND");});
test("validate capacity and code",()=>{const m=new RoomManager();assert.throws(()=>m.create("a","s1",1));assert.throws(()=>m.getForUser("bad","a"));});