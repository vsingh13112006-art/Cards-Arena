import { randomInt } from "node:crypto";
export const MAX_ROOM_PLAYERS = 6;
export interface PublicRoom { code: string; hostUserId: string; createdAt: number; maxPlayers: number; players: Array<{ userId: string; seat: number }> }
interface Member { userId: string; socketId: string; seat: number }
interface Room { code: string; hostUserId: string; createdAt: number; maxPlayers: number; members: Member[] }
export class RoomError extends Error { constructor(public readonly code: string) { super(code); this.name = "RoomError"; } }
const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const newCode = () => Array.from({length:6},()=>alphabet[randomInt(alphabet.length)]).join("");
export class RoomManager {
 private rooms = new Map<string,Room>();
 create(userId:string,socketId:string,maxPlayers=6):PublicRoom {
  if(!userId||!socketId) throw new RoomError("INVALID_MEMBER");
  if(!Number.isInteger(maxPlayers)||maxPlayers<2||maxPlayers>MAX_ROOM_PLAYERS) throw new RoomError("INVALID_MAX_PLAYERS");
  let code=newCode(); for(let i=0;this.rooms.has(code);i++){if(i>=20)throw new RoomError("ROOM_CODE_UNAVAILABLE");code=newCode();}
  const room={code,hostUserId:userId,createdAt:Date.now(),maxPlayers,members:[{userId,socketId,seat:0}]};
  this.rooms.set(code,room); return this.publicView(room);
 }
 join(input:string,userId:string,socketId:string):PublicRoom {
  const room=this.require(input);
  if(room.members.some(m=>m.userId===userId))throw new RoomError("ALREADY_IN_ROOM");
  if(room.members.length>=room.maxPlayers)throw new RoomError("ROOM_FULL");
  room.members.push({userId,socketId,seat:room.members.length}); return this.publicView(room);
 }
 leave(input:string,userId:string):PublicRoom|null {
  const room=this.require(input); const i=room.members.findIndex(m=>m.userId===userId);
  if(i<0)throw new RoomError("NOT_ROOM_MEMBER"); room.members.splice(i,1);
  if(!room.members.length){this.rooms.delete(room.code);return null;}
  room.members.forEach((m,index)=>m.seat=index);
  if(room.hostUserId===userId)room.hostUserId=room.members[0].userId;
  return this.publicView(room);
 }
 leaveBySocket(socketId:string):Array<{code:string;room:PublicRoom|null}> {
  const changes:Array<{code:string;room:PublicRoom|null}>=[];
  for(const room of [...this.rooms.values()]){const member=room.members.find(m=>m.socketId===socketId);if(member)changes.push({code:room.code,room:this.leave(room.code,member.userId)});}
  return changes;
 }
 getForUser(input:string,userId:string):PublicRoom {
  const room=this.require(input);if(!room.members.some(m=>m.userId===userId))throw new RoomError("NOT_ROOM_MEMBER");return this.publicView(room);
 }
 private require(input:string):Room {
  if(typeof input!=="string"||!/^[A-HJ-NP-Z2-9]{6}$/i.test(input.trim()))throw new RoomError("INVALID_ROOM_CODE");
  const room=this.rooms.get(input.trim().toUpperCase());if(!room)throw new RoomError("ROOM_NOT_FOUND");return room;
 }
 private publicView(room:Room):PublicRoom {return {code:room.code,hostUserId:room.hostUserId,createdAt:room.createdAt,maxPlayers:room.maxPlayers,players:room.members.map(({userId,seat})=>({userId,seat}))};}
}