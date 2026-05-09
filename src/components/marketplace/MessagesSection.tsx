import React, { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { MessageSquare, Search, Send, User, MapPin, Play, Pause, ChevronLeft, Check, CheckCheck, Square, Mic, Image as ImageIcon, Loader2 } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { io, Socket } from 'socket.io-client';

export default function MessagesSection() {
  const { t } = useTranslation();
  const [conversations, setConversations] = useState<any[]>([]);
  const [activeChat, setActiveChat] = useState<any | null>(null);
  const [messages, setMessages] = useState<any[]>([]);
  const [newMessage, setNewMessage] = useState('');
  const [socket, setSocket] = useState<Socket | null>(null);
  const [currentUser, setCurrentUser] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [isTyping, setIsTyping] = useState(false);
  
  const [searchQuery, setSearchQuery] = useState('');
  
  // Attachments & Voice
  const [isRecording, setIsRecording] = useState(false);
  const [mediaRecorder, setMediaRecorder] = useState<MediaRecorder | null>(null);
  const [audioChunks, setAudioChunks] = useState<Blob[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const typingTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const activeChatRef = useRef<any | null>(null);

  useEffect(() => {
    activeChatRef.current = activeChat;
  }, [activeChat]);

  useEffect(() => {
    const userStr = localStorage.getItem('m3allem_user');
    if (userStr) {
      setCurrentUser(JSON.parse(userStr));
    }
  }, []);

  useEffect(() => {
    if (!currentUser) return;

    fetchConversations();

    const newSocket = io();
    setSocket(newSocket);

    newSocket.on('connect', () => {
      newSocket.emit('join', currentUser.id);
    });

    newSocket.on('receive_message', (message) => {
      const currentActiveChat = activeChatRef.current;
      const sId = message.senderId || message.sender_id;
      const rId = message.receiverId || message.receiver_id;
      setMessages(prev => {
        // Only append if we are currently looking at this chat
        if (currentActiveChat && (sId === currentActiveChat.id || rId === currentActiveChat.id)) {
          // If we receive a message in the active chat, mark it read
          if (rId === currentUser.id) {
             newSocket.emit('mark_read', { messageIds: [message.id], readerId: currentUser.id, senderId: currentActiveChat.id });
          }
          return [...prev, message];
        } else {
          return prev;
        }
      });
      fetchConversations(); // Always refresh conversations to show badging or move chat to top
    });

    newSocket.on('user_typing', (data) => {
      const currentActiveChat = activeChatRef.current;
      if (currentActiveChat && data && data.from === currentActiveChat.id) {
        setIsTyping(data.isTyping);
      }
    });

    newSocket.on('messages_read', (data) => {
      if (!data || !data.messageIds) return;
      setMessages(prev => prev.map(m => 
        data.messageIds.includes(m.id) ? { ...m, status: 'read' } : m
      ));
    });

    return () => {
      newSocket.disconnect();
    };
  }, [currentUser]);

  const fetchConversations = () => {
    const token = localStorage.getItem('m3allem_token');
    fetch(`/api/conversations`, {
      headers: {
        'Authorization': `Bearer ${token}`
      }
    })
      .then(res => {
        if (!res.ok) throw new Error('Failed to fetch conversations');
        return res.json();
      })
      .then(data => {
        setConversations(data);
        setLoading(false);
      })
      .catch(err => {
        console.error(err);
        setLoading(false);
      });
  };

  const loadChat = (otherUser: any) => {
    setActiveChat(otherUser);
    setIsTyping(false);
    const token = localStorage.getItem('m3allem_token');
    
    fetch(`/api/messages/${currentUser.id}/${otherUser.id}`, {
      headers: {
        'Authorization': `Bearer ${token}`
      }
    })
      .then(res => res.json())
      .then(data => {
        setMessages(data);
        
        const unreadIds = data
          .filter((m: any) => m.receiverId === currentUser.id && m.status !== 'read')
          .map((m: any) => m.id);
          
        if (unreadIds.length > 0 && socket) {
          socket.emit('mark_read', { messageIds: unreadIds, readerId: currentUser.id, senderId: otherUser.id });
        }

        // Remove unread count locally for optimism
        setConversations(prev => prev.map(c => 
          c.otherUser.id === otherUser.id ? { ...c, unreadCount: 0 } : c
        ));
      })
      .catch(err => console.error(err));
  };

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isTyping]);

  const handleTyping = (e: React.ChangeEvent<HTMLInputElement>) => {
    setNewMessage(e.target.value);
    
    if (!socket || !activeChat) return;

    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    
    socket.emit('typing_start', { to: activeChat.id, from: currentUser.id });
    
    typingTimeoutRef.current = setTimeout(() => {
      socket.emit('typing_stop', { to: activeChat.id, from: currentUser.id });
    }, 2000);
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !socket || !activeChat) return;

    setIsUploading(true);
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onloadend = async () => {
      const base64 = reader.result as string;
      try {
        const res = await fetch('/api/upload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ file: base64, type: 'image' })
        });
        const { url } = await res.json();
        
        const payload = {
          sender_id: currentUser.id,
          receiver_id: activeChat.id,
          type: 'image',
          image_url: url
        };
        socket.emit('send_message', payload);

        setMessages(prev => [...prev, {
          id: Date.now().toString(),
          senderId: currentUser.id, receiverId: activeChat.id,
          sender_id: currentUser.id, receiver_id: activeChat.id,
          type: 'image', image_url: url, status: 'sent',
          createdAt: new Date().toISOString()
        }]);
        fetchConversations();
      } catch (err) {
        console.error("Image upload failed", err);
      } finally {
        setIsUploading(false);
      }
    };
  };

  const handleShareLocation = () => {
    if (!navigator.geolocation || !socket || !activeChat) return;

    navigator.geolocation.getCurrentPosition((position) => {
      const payload = {
        sender_id: currentUser.id,
        receiver_id: activeChat.id,
        type: 'location',
        latitude: position.coords.latitude,
        longitude: position.coords.longitude
      };
      socket.emit('send_message', payload);

      setMessages(prev => [...prev, {
        id: Date.now().toString(),
        senderId: currentUser.id, receiverId: activeChat.id,
        sender_id: currentUser.id, receiver_id: activeChat.id,
        type: 'location', latitude: position.coords.latitude, longitude: position.coords.longitude,
        status: 'sent', createdAt: new Date().toISOString()
      }]);
      fetchConversations();
    }, (err) => {
      console.error("Failed to get location", err);
    });
  };

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      setMediaRecorder(recorder);
      setAudioChunks([]);

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) {
          setAudioChunks((prev) => [...prev, e.data]);
        }
      };

      recorder.onstop = async () => {
        const audioBlob = new Blob(audioChunks, { type: 'audio/webm' });
        const reader = new FileReader();
        reader.readAsDataURL(audioBlob);
        reader.onloadend = async () => {
          const base64Audio = reader.result as string;
          
          const res = await fetch('/api/upload', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ file: base64Audio, type: 'audio' })
          });
          const { url } = await res.json();

          if (socket && activeChat) {
            socket.emit('send_message', {
              sender_id: currentUser.id,
              receiver_id: activeChat.id,
              type: 'voice',
              audio_url: url
            });

            setMessages(prev => [...prev, {
              id: Date.now().toString(),
              senderId: currentUser.id, receiverId: activeChat.id,
              sender_id: currentUser.id, receiver_id: activeChat.id,
              type: 'voice', audio_url: url, status: 'sent',
              createdAt: new Date().toISOString()
            }]);
            fetchConversations();
          }
        };
      };

      recorder.start();
      setIsRecording(true);
    } catch (err) {
      console.error("Failed to start recording", err);
    }
  };

  const stopRecording = () => {
    if (mediaRecorder) {
      mediaRecorder.stop();
      setIsRecording(false);
      mediaRecorder.stream.getTracks().forEach(track => track.stop());
    }
  };

  const handleSendMessage = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!newMessage.trim() || !socket || !activeChat) return;

    const payload = {
      sender_id: currentUser.id,
      receiver_id: activeChat.id,
      content: newMessage.trim(),
      type: 'text'
    };

    socket.emit('send_message', payload);

    // Optimistic UI update
    const optimisticMsg = {
      id: Date.now().toString(),
      senderId: currentUser.id,
      receiverId: activeChat.id,
      sender_id: currentUser.id,
      receiver_id: activeChat.id,
      content: payload.content,
      type: payload.type,
      status: 'sent',
      createdAt: new Date().toISOString()
    };
    
    setMessages(prev => [...prev, optimisticMsg]);
    
    setNewMessage('');
    socket.emit('typing_stop', { to: activeChat.id, from: currentUser.id });
    
    // Refresh conversation list to bump this chat to top
    fetchConversations();
  };

  return (
    <div className="p-4 md:p-12 max-w-7xl mx-auto h-[max(calc(100vh-140px),600px)] flex flex-col pt-0 md:pt-12">
      <div className="hidden md:block mb-8">
        <h1 className="text-4xl md:text-6xl font-bold tracking-tighter mb-4 text-[var(--text)]">
          {t('messages_title_1', 'Your ')} <span className="text-[var(--accent)]">{t('messages_title_2', 'Messages.')}</span>
        </h1>
        <p className="text-[var(--text-muted)] text-lg">{t('messages_subtitle', 'Communicate directly with your artisans.')}</p>
      </div>

      <div className="flex-1 bg-[var(--card-bg)] border border-[var(--border)] md:rounded-[40px] rounded-3xl overflow-hidden flex flex-col md:flex-row shadow-[0_8px_30px_rgb(0,0,0,0.04)] dark:shadow-[0_8px_30px_rgb(0,0,0,0.1)] relative">
        <div className={`w-full md:w-1/3 border-r border-[var(--border)] flex-col bg-[var(--bg)]/50 backdrop-blur-3xl absolute inset-0 md:relative z-10 transition-transform duration-300 md:translate-x-0 ${activeChat ? '-translate-x-full md:flex' : 'flex'}`}>
          <div className="p-6 border-b border-[var(--border)] bg-transparent">
            <h2 className="text-xl font-bold mb-4 md:hidden">Messages</h2>
            <div className="relative">
              <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-[var(--text-muted)]/50" size={18} />
              <input 
                type="text" 
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('messages_placeholder_search', 'Search conversations...')} 
                className="w-full bg-[var(--bg)] border border-[var(--border)] rounded-[20px] py-3 pl-12 pr-4 focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/20 focus:border-[var(--accent)] transition-all text-sm text-[var(--text)] shadow-sm"
              />
            </div>
          </div>
          <div className="flex-1 overflow-y-auto p-4 space-y-2 custom-scrollbar">
            {loading ? (
              <div className="flex items-center justify-center h-full text-[var(--text-muted)]">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-[var(--accent)]" />
              </div>
            ) : conversations.filter(c => c.otherUser.name?.toLowerCase().includes(searchQuery.toLowerCase())).length === 0 ? (
              <div className="flex flex-col items-center justify-center h-full text-[var(--text-muted)] text-center p-4">
                <MessageSquare className="w-12 h-12 mb-4 opacity-20" />
                <p>{searchQuery ? 'No conversations match your search.' : 'No conversations yet.'}</p>
              </div>
            ) : (
              conversations.filter(c => c.otherUser.name?.toLowerCase().includes(searchQuery.toLowerCase())).map((conv, idx) => (
                <div 
                  key={idx} 
                  onClick={() => loadChat(conv.otherUser)}
                  className={`p-4 rounded-[24px] cursor-pointer transition-all flex items-center gap-4 ${activeChat?.id === conv.otherUser.id ? 'bg-[var(--accent)]/10 text-[var(--accent)] border border-[var(--accent)]/20 shadow-sm' : 'hover:bg-[var(--bg)] hover:shadow-sm border border-transparent'}`}
                >
                  <div className="w-14 h-14 rounded-full bg-[var(--bg)] relative shrink-0 border border-[var(--border)] overflow-hidden shadow-sm">
                    {conv.otherUser.avatarUrl ? (
                      <img src={conv.otherUser.avatarUrl} alt="" className="w-full h-full object-cover" />
                    ) : (
                      <User className="w-6 h-6 absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
                    )}
                    {conv.otherUser.role && (
                      <div className="absolute bottom-0 right-0 w-3.5 h-3.5 bg-emerald-500 rounded-full border-2 border-[var(--card-bg)] shadow-sm"></div>
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex justify-between items-center mb-1">
                      <h4 className={`font-bold truncate ${activeChat?.id === conv.otherUser.id ? 'text-[var(--accent)]' : 'text-[var(--text)]'}`}>{conv.otherUser.name || 'User'}</h4>
                      <span className="text-[10px] font-medium opacity-50 shrink-0">
                        {conv.lastMessage ? new Date(conv.lastMessage.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : ''}
                      </span>
                    </div>
                    <p className={`text-sm truncate ${conv.unreadCount > 0 ? 'text-[var(--text)] font-semibold' : 'text-[var(--text-muted)]'}`}>
                      {conv.lastMessage?.type === 'audio' ? '🎵 Audio message' : 
                       conv.lastMessage?.type === 'location' ? '📍 Location' : 
                       conv.lastMessage?.type === 'image' ? '📷 Image' :
                       conv.lastMessage?.content || 'No messages yet'}
                    </p>
                  </div>
                  {conv.unreadCount > 0 && (
                    <div className="w-6 h-6 rounded-full bg-[var(--accent)] text-white text-xs font-bold flex items-center justify-center shadow-md">
                      {conv.unreadCount}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
        
        {/* Right Pane (Chat) */}
        <div className={`flex-1 flex flex-col bg-[var(--bg)]/30 backdrop-blur-sm absolute inset-0 md:relative z-20 transition-transform duration-300 md:translate-x-0 ${activeChat ? 'translate-x-0' : 'translate-x-full md:block hidden'}`}>
          {activeChat ? (
            <>
              {/* Chat Header */}
              <div className="p-4 md:p-6 border-b border-[var(--border)] flex justify-between items-center bg-[var(--card-bg)]/80 backdrop-blur-xl z-10 sticky top-0">
                <div className="flex items-center gap-4">
                  <button 
                    onClick={() => setActiveChat(null)}
                    className="p-2 -ml-2 hover:bg-[var(--bg)] rounded-xl transition-colors md:hidden"
                  >
                    <ChevronLeft size={24} />
                  </button>
                  <div className="relative shadow-sm rounded-full bg-[var(--bg)]">
                    <div className="w-12 h-12 rounded-full overflow-hidden border border-[var(--border)] relative">
                      {activeChat.avatarUrl ? (
                         <img src={activeChat.avatarUrl} alt="" className="w-full h-full object-cover" />
                      ) : (
                         <User className="w-5 h-5 absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
                      )}
                    </div>
                  </div>
                  <div>
                    <h3 className="font-bold text-lg text-[var(--text)]">{activeChat.name || 'User'}</h3>
                    <p className="text-[var(--text-muted)] text-sm font-medium flex items-center gap-2">
                      {isTyping ? (
                        <span className="text-[var(--accent)] animate-pulse">typing...</span>
                      ) : (
                         <span className="flex items-center gap-1.5 1">
                           <span className="w-2 h-2 rounded-full bg-emerald-500"></span> Online
                         </span>
                      )}
                    </p>
                  </div>
                </div>
              </div>

              {/* Chat Messages */}
              <div className="flex-1 overflow-y-auto p-4 md:p-6 space-y-6 custom-scrollbar bg-[var(--bg)]/10">
                {messages.length === 0 ? (
                  <div className="flex items-center justify-center h-full">
                    <p className="text-[var(--text-muted)] text-sm px-4 py-2 bg-[var(--bg)] rounded-full border border-[var(--border)]">Say hello to {activeChat.name} 👋</p>
                  </div>
                ) : (
                  <AnimatePresence>
                    {messages.map((msg, i) => {
                      const isMe = msg.sender_id === currentUser.id || msg.senderId === currentUser.id;
                      const showAvatar = !isMe && (i === 0 || messages[i-1]?.senderId !== msg.senderId);
                      
                      return (
                        <motion.div 
                          key={i} 
                          initial={{ opacity: 0, y: 10 }}
                          animate={{ opacity: 1, y: 0 }}
                          className={`flex gap-3 max-w-[85%] md:max-w-[70%] ${isMe ? 'ml-auto flex-row-reverse' : ''}`}
                        >
                          {!isMe && showAvatar && (
                            <div className="w-8 h-8 rounded-full bg-[var(--card-bg)] shrink-0 border border-[var(--border)] overflow-hidden shadow-sm mt-auto block">
                               {activeChat.avatarUrl ? (
                                  <img src={activeChat.avatarUrl} alt="" className="w-full h-full object-cover" />
                                ) : (
                                  <User className="w-4 h-4 absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
                               )}
                            </div>
                          )}
                          {!isMe && !showAvatar && <div className="w-8 shrink-0" />}

                          <div className={`p-4 rounded-3xl shadow-sm border border-[var(--border)]/50 ${
                            isMe 
                              ? 'bg-[var(--accent)] text-white rounded-br-sm border-transparent' 
                              : 'bg-[var(--card-bg)] text-[var(--text)] rounded-bl-sm'
                          }`}>
                            {msg.type === 'image' && (
                              <img src={msg.image_url} alt="Shared image" className="rounded-xl max-w-full mb-2 border border-black/10" />
                            )}
                            {msg.type === 'location' && (
                              <div className="flex items-center gap-2 text-sm bg-black/10 p-3 rounded-2xl mb-2 backdrop-blur-sm">
                                <MapPin size={16} />
                                <span>Shared Location: {msg.latitude.toFixed(4)}, {msg.longitude.toFixed(4)}</span>
                              </div>
                            )}
                            {msg.type === 'voice' && (
                              <div className="flex items-center gap-3 bg-black/10 p-2 rounded-full mb-2 pr-4 backdrop-blur-sm">
                                <button className="w-10 h-10 rounded-full bg-white text-[var(--accent)] flex items-center justify-center shadow-lg hover:scale-105 active:scale-95 transition-all">
                                  <Play size={16} className="ml-1" />
                                </button>
                                <div className="h-1 flex-1 bg-white/30 rounded-full overflow-hidden w-24">
                                  <div className="h-full w-1/3 bg-white rounded-full"></div>
                                </div>
                                <span className="text-xs font-medium">0:04</span>
                              </div>
                            )}
                            <p className="text-[15px] leading-relaxed break-words">{msg.content}</p>
                            <div className={`flex justify-end gap-1 mt-1.5 items-center ${isMe ? 'text-white/70' : 'text-[var(--text-muted)]/70'}`}>
                              <span className="text-[10px] font-medium tracking-wide">
                                {new Date(msg.createdAt || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                              </span>
                              {isMe && (
                                <div className="ml-1 opacity-90">
                                  {msg.status === 'read' ? <CheckCheck size={14} className="text-white" /> : <Check size={14} />}
                                </div>
                              )}
                            </div>
                          </div>
                        </motion.div>
                      );
                    })}
                  </AnimatePresence>
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Chat Input */}
              <div className="p-4 md:p-6 border-t border-[var(--border)] bg-[var(--card-bg)]/80 backdrop-blur-xl z-10 sticky bottom-0">
                <div className="flex gap-2 mb-3 px-2">
                  <button 
                    type="button"
                    onClick={isRecording ? stopRecording : startRecording}
                    className={`p-2 rounded-full transition-all flex items-center justify-center shadow-sm ${isRecording ? 'bg-[var(--destructive)] text-white animate-pulse' : 'bg-[var(--bg)] border border-[var(--border)] text-[var(--text)] hover:shadow-md'}`}
                    title="Voice Message"
                  >
                    {isRecording ? <Square size={18} /> : <Mic size={18} />}
                  </button>
                  
                  {!isRecording && (
                    <>
                      <button 
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        disabled={isUploading}
                        className="p-2 bg-[var(--bg)] border border-[var(--border)] text-[var(--text)] hover:shadow-md rounded-full transition-all disabled:opacity-50 flex items-center justify-center shadow-sm"
                        title="Send Photo"
                      >
                        {isUploading ? <Loader2 size={18} className="animate-spin" /> : <ImageIcon size={18} />}
                      </button>
                      <input 
                        type="file"
                        ref={fileInputRef}
                        onChange={handleImageUpload}
                        accept="image/*"
                        className="hidden"
                      />
                      
                      <button 
                        type="button"
                        onClick={handleShareLocation}
                        className="p-2 bg-[var(--bg)] border border-[var(--border)] text-[var(--text)] hover:shadow-md rounded-full transition-all flex items-center justify-center shadow-sm"
                        title="Share Location"
                      >
                        <MapPin size={18} />
                      </button>
                    </>
                  )}
                </div>

                {!isRecording ? (
                  <form 
                    onSubmit={handleSendMessage}
                    className="flex items-center gap-3"
                  >
                    <input
                      type="text"
                      value={newMessage}
                      onChange={handleTyping}
                      placeholder="Message..."
                      className="flex-1 bg-[var(--bg)] border border-[var(--border)] rounded-full py-4 px-6 focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/20 focus:border-[var(--accent)] transition-all shadow-sm"
                    />
                    <button 
                      type="submit"
                      disabled={!newMessage.trim()}
                      className="w-14 h-14 rounded-full bg-[var(--accent)] text-white flex items-center justify-center shrink-0 disabled:opacity-50 disabled:cursor-not-allowed hover:bg-opacity-90 transition-all shadow-lg hover:shadow-xl hover:-translate-y-0.5 active:translate-y-0 disabled:hover:translate-y-0 disabled:hover:shadow-none"
                    >
                      <Send size={20} className="ml-1" />
                    </button>
                  </form>
                ) : (
                  <div className="flex items-center w-full py-4 px-6 bg-[var(--bg)] border border-[var(--destructive)] text-[var(--destructive)] font-bold text-sm rounded-full animate-pulse shadow-sm">
                    Recording audio message...
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="flex flex-col items-center justify-center h-full text-[var(--text-muted)] p-8">
              <div className="w-24 h-24 rounded-full bg-[var(--bg)] border-2 border-[var(--border)] flex items-center justify-center mb-6 shadow-sm relative">
                <div className="absolute inset-0 rounded-full border-2 border-[var(--accent)] animate-ping opacity-20"></div>
                <MessageSquare size={32} className="opacity-50 text-[var(--accent)]" />
              </div>
              <h3 className="text-3xl font-bold mb-3 text-[var(--text)] tracking-tight">Select a conversation</h3>
              <p className="text-center max-w-sm text-lg leading-relaxed">Choose a message from the list to start chatting.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
