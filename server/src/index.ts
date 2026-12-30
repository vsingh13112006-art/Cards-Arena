import Fastify from "fastify";
import { Server } from "socket.io";
import { env } from "./env.js";
import { verifySupabaseAccessToken } from "./auth.js";
import { RoomError, RoomManager } from "./room-manager.js";
const app=Fastify({logger:{level:env.NODE_ENV==="production"?"info":"debug",redact:["req.headers.authorization","*.token","*.access_token"]}});
const io=new Server(app.server,{cors:{origin:env.webOrigins,methods:["GET","POST"]},transports:["websocket","polling"]});
const rooms=new RoomManager();
io.use(async(socket,next)=>{const a=socket.handshake.auth.accessToken;const h=socket.handshake.headers.authorization;const token=typeof a==="string"?a:typeof h==="string"&&h.startsWith("Bearer ")?h.slice(7):"";try{const user=await verifySupabaseAccessToken(token,{url:env.SUPABASE_URL,publishableKey:env.SUPABASE_PUBLISHABLE_KEY});socket.data.userId=user.id;next();}catch(e){next(new Error(e instanceof Error&&e.message==="AUTH_SERVICE_UNAVAILABLE"?"AUTH_SERVICE_UNAVAILABLE":"UNAUTHENTICATED"));}});
type Result<T>={ok:true;data:T}|{ok:false;error:string};
function ack<T>(cb:unknown,fn:()=>T){try{const data=fn();if(typeof cb==="function")(cb as (r:Result<T>)=>void)({ok:true,data});}catch(e){if(typeof cb==="function")(cb as (r:Result<T>)=>void)({ok:false,error:e instanceof RoomError?e.code:"INTERNAL_ERROR"});}}
io.on("connection",socket=>{
 const userId=socket.data.userId as string;
 socket.on("room:create",(payload:unknown,cb?:unknown)=>ack(cb,()=>{const n=typeof payload==="object"&&payload!==null&&"maxPlayers" in payload?Number((payload as {maxPlayers:unknown}).maxPlayers):6;const r=rooms.create(userId,socket.id,n);void socket.join(r.code);return r;}));
 socket.on("room:join",(payload:unknown,cb?:unknown)=>ack(cb,()=>{const code=typeof payload==="object"&&payload!==null&&"code" in payload?(payload as {code?:unknown}).code:undefined;if(typeof code!=="string")throw new RoomError("INVALID_ROOM_CODE");const r=rooms.join(code,userId,socket.id);void socket.join(r.code);io.to(r.code).emit("room:updated",r);return r;}));
 socket.on("room:leave",(payload:unknown,cb?:unknown)=>ack(cb,()=>{const code=typeof payload==="object"&&payload!==null&&"code" in payload?(payload as {code?:unknown}).code:undefined;if(typeof code!=="string")throw new RoomError("INVALID_ROOM_CODE");const r=rooms.leave(code,userId);void socket.leave(code.trim().toUpperCase());io.to(code.trim().toUpperCase()).emit("room:updated",r);return {left:true,room:r};}));
 socket.on("room:get",(payload:unknown,cb?:unknown)=>ack(cb,()=>{const code=typeof payload==="object"&&payload!==null&&"code" in payload?(payload as {code?:unknown}).code:undefined;if(typeof code!=="string")throw new RoomError("INVALID_ROOM_CODE");return rooms.getForUser(code,userId);}));
 socket.on("disconnect",()=>{for(const {code,room} of rooms.leaveBySocket(socket.id))if(room)io.to(code).emit("room:updated",room);});
});
app.get("/healthz",async()=>({status:"ok",service:"cards-arena-server"}));
app.get("/readyz",async(_request,reply)=>{if(!env.SUPABASE_URL||!env.SUPABASE_PUBLISHABLE_KEY)return reply.code(503).send({status:"not_ready",reason:"AUTH_NOT_CONFIGURED"});return {status:"ready_for_auth",service:"cards-arena-server"};});
const shutdown=async(signal:string)=>{app.log.info({signal},"Shutting down Cards Arena server");io.close();await app.close();process.exit(0);};
process.once("SIGINT",()=>void shutdown("SIGINT"));process.once("SIGTERM",()=>void shutdown("SIGTERM"));
try{await app.listen({host:env.HOST,port:env.PORT});}catch(error){app.log.error(error,"Failed to start Cards Arena server");process.exit(1);}