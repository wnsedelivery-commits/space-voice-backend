const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static("public"));

const rooms = {};

// كائن لحفظ آيدي فايربيز الخاص بكل متصل لتنظيف الغرفة عند انقطاع النت فجأة
const socketToUser = {}; 

io.on("connection", (socket) => {
  console.log("User connected:", socket.id);
  
  // إرسال الغرف للمستخدم فور دخوله الموقع
  socket.emit("update-rooms", rooms);

  // 1. إنشاء غرفة جديدة
  socket.on("create-room", (roomData) => {
    const roomId = roomData.roomId; 
    const userId = roomData.userId; // آيدي المنشئ من Firebase

    if (!roomId) return; // حماية

    rooms[roomId] = {
      name: roomData.name,
      limit: roomData.limit || 10,
      users: [] 
    };

    socket.join(roomId);
    socket.roomId = roomId;
    
    // ربط آيدي السوكيت بآيدي فايربيز
    socketToUser[socket.id] = { roomId: roomId, userId: userId };

    // إضافة المنشئ لقائمة المتواجدين بالغرفة 
    rooms[roomId].users.push(userId);

    // الرد على فلاتر لفتح شاشة الغرفة
    socket.emit("room-joined", { roomId: roomId, users: [], roomName: roomData.name });
    io.emit("update-rooms", rooms); 
  });

  // 2. الانضمام إلى غرفة 
  socket.on("join-room", (data) => {
    const roomId = data.roomId;
    const userId = data.userId;
    const room = rooms[roomId];

    // التحقق من أن الغرفة موجودة
    if (!room) return socket.emit("error-msg", "الغرفة غير موجودة أو تم حذفها");
    if (room.users.length >= room.limit) return socket.emit("error-msg", "الغرفة ممتلئة");
    
    // منع دخول المستخدم مرتين إذا ضغط بسرعة
    if (room.users.includes(userId)) return; 

    socket.join(roomId);
    socket.roomId = roomId; 
    socketToUser[socket.id] = { roomId: roomId, userId: userId };
    
    // إرسال بيانات الغرفة للمستخدم ليتصل بالبقية
    socket.emit("room-joined", { roomId: roomId, users: room.users, roomName: room.name });
    
    // إخبار البقية بوجود شخص جديد 
    socket.to(roomId).emit("user-joined", { userId: userId });

    room.users.push(userId);
    io.emit("update-rooms", rooms);
  });

  // 3. الخروج الإرادي من الغرفة 
  socket.on("leave-room", (data) => {
    const roomId = data.roomId;
    const userId = data.userId;

    if (roomId && rooms[roomId]) {
      socket.leave(roomId);
      
      // إزالة المستخدم من مصفوفة الغرفة
      rooms[roomId].users = rooms[roomId].users.filter(id => id !== userId);
      
      // إخبار باقي أعضاء الغرفة لإخفاء صورته وإغلاق اتصال الصوت معه
      socket.to(roomId).emit("user-left", { userId: userId });

      // حذف الغرفة إذا أصبحت فارغة
      if (rooms[roomId].users.length === 0) {
        delete rooms[roomId];
      }
      io.emit("update-rooms", rooms);
    }
  });

  // 4. 🚀🚀 التعديل الأهم: تبادل إشارات WebRTC للصوت باستخدام Firebase UID
  socket.on("signal", (data) => {
    let targetSocketId = null;
    
    // البحث في قائمة المتصلين لمعرفة السوكيت آيدي للشخص المطلوب بناءً على الـ userId الخاص به
    for (const [sId, userData] of Object.entries(socketToUser)) {
      if (userData.userId === data.to) {
        targetSocketId = sId;
        break;
      }
    }

    // إذا وجدنا الشخص، نرسل له إشارة الصوت
    if (targetSocketId) {
      io.to(targetSocketId).emit("signal", {
        from: data.from, // الـ UID الخاص بالمرسل
        signal: data.signal
      });
    }
  });
  // ترقية المستخدم من مستمع إلى متحدث
  socket.on("promote-user", (data) => {
    const roomId = data.roomId;
    const userId = data.userId;
    // نشر الخبر لجميع من في الغرفة (باستثناء صاحب الطلب نفسه)
    socket.to(roomId).emit("user-promoted", { userId: userId });
  });

  // 5. الخروج وقطع الاتصال (إغلاق التطبيق أو فقدان النت)
  socket.on("disconnect", () => {
    console.log("User disconnected:", socket.id);
    
    const userData = socketToUser[socket.id];
    
    if (userData && rooms[userData.roomId]) {
      const roomId = userData.roomId;
      const userId = userData.userId;

      // إزالة المستخدم من مصفوفة الغرفة
      rooms[roomId].users = rooms[roomId].users.filter(id => id !== userId);
      
      // إخبار البقية لاخفاء صورته وإغلاق اتصال الصوت
      socket.to(roomId).emit("user-left", { userId: userId });

      if (rooms[roomId].users.length === 0) {
        delete rooms[roomId];
      }
      
      delete socketToUser[socket.id];
      io.emit("update-rooms", rooms);
    }
  });
});

server.listen(3000, () => {
  console.log("Server is running on port 3000");
});