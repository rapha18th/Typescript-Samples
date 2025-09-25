import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Phone, PhoneOff, X, Loader, AlertTriangle, Mic,
  User, ArrowRight
} from 'lucide-react';
import { useConversation } from '@elevenlabs/react';
import { callService } from '../services/callService';

interface CallModalProps {
  isOpen: boolean;
  onClose: () => void;
  profileId: string;
}

const AGENT_ID = 'agent_8601k5v6m39yfg4bec4afg21ja6y';

type CallState = 'idle' | 'connecting' | 'connected' | 'ending' | 'ended';

interface ConversationMessage {
  timestamp: string;
  source: 'agent' | 'user';
  message: string;
}

export const CallModal: React.FC<CallModalProps> = ({ isOpen, onClose, profileId }) => {
  const [callState, setCallState] = useState<CallState>('idle');
  const [connErr, setConnErr] = useState<string | null>(null);
  const [termination, setTermination] = useState<string | null>(null);

  const [userName, setUserName] = useState<string>('');
  const [showNameInput, setShowNameInput] = useState<boolean>(false);
  const [nameInputValue, setNameInputValue] = useState<string>('');

  const [conversationMessages, setConversationMessages] = useState<ConversationMessage[]>([]);
  const callBeganRef = useRef<number | null>(null);
  const isProcessingEndRef = useRef(false);

  // ElevenLabs conversation hook
  const {
    startSession,
    endSession,
    status,
    isSpeaking,
    setVolume: setRemoteVolume,
  } = useConversation({
    onConnect: () => {
      console.log('Connected to conversation');
      callBeganRef.current = Date.now();
      setCallState('connected');
      setConnErr(null);
      setTermination(null);
      setConversationMessages([]); // fresh log for each session
    },
    onMessage: (message: { source?: string; message?: string } | any) => {
      // Working modal behavior: message has shape { source, message }
      const src = (message?.source === 'agent' || message?.source === 'user') ? (message.source as 'agent' | 'user') : 'agent';
      const text = typeof message === 'string' ? message : (message?.message ?? '');
      if (!text) return;
      setConversationMessages(prev => [
        ...prev,
        {
          timestamp: new Date().toLocaleTimeString(),
          source: src,
          message: text,
        },
      ]);
    },
    onError: (error: any) => {
      console.error('Conversation error:', error);
      setConnErr(error?.message ?? 'Conversation error');
      setCallState('idle');
    },
    onDisconnect: () => {
      console.log('Conversation disconnected');
      if (!isProcessingEndRef.current && callState === 'connected') {
        setTermination('The assistant ended the call');
        // Auto-save on unexpected disconnect
        endCallAndSave();
      } else {
        setCallState('idle');
      }
    },
  });

  // Read saved name when modal opens
  useEffect(() => {
    if (isOpen) {
      const savedName = localStorage.getItem('userName');
      if (savedName) {
        setUserName(savedName);
        setShowNameInput(false);
      } else {
        setShowNameInput(true);
      }
      // Reset visible state each open
      setConnErr(null);
      setTermination(null);
      setCallState('idle');
      setConversationMessages([]);
      callBeganRef.current = null;
      isProcessingEndRef.current = false;
    }
  }, [isOpen]);

  // Apply remote volume if supported (optional)
  useEffect(() => {
    if (status === 'connected' && setRemoteVolume) {
      try {
        setRemoteVolume({ volume: 0.9 });
      } catch {
        /* ignore */
      }
    }
  }, [status, setRemoteVolume]);

  const buildTranscript = useCallback((messages: ConversationMessage[]): string => {
    if (!messages.length) return '';
    return messages
      .map(m => `[${m.timestamp}] ${m.source === 'agent' ? 'Iris (AI Assistant)' : 'You'}: ${m.message}`)
      .join('\n\n');
  }, []);

  const askMicPermission = async (): Promise<boolean> => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach(t => t.stop());
      return true;
    } catch (err: any) {
      setConnErr(`Microphone access is required: ${err?.message ?? 'permission denied'}`);
      return false;
    }
  };

  const startCall = async () => {
    if (callState !== 'idle') return;
    if (!profileId) {
      setConnErr('Missing profile data.');
      return;
    }
    if (!userName) {
      setConnErr('Please enter your name first.');
      setShowNameInput(true);
      return;
    }

    setCallState('connecting');
    setConnErr(null);
    setTermination(null);

    if (!(await askMicPermission())) {
      setCallState('idle');
      return;
    }

    try {
      // Fetch briefing for dynamicVariables (keeps your backend in play)
      const briefing = await callService.getCallBriefing(profileId);
      const memory_summary = briefing?.memory_summary || '';

      const dynamicVariables = {
        user_name: userName,
        memory_summary,
        profile_id: profileId,
      };

      await (startSession as any)({
        agentId: AGENT_ID,
        dynamicVariables,
      });
      // onConnect will flip state to 'connected'
    } catch (e: any) {
      console.error('Failed to start session:', e);
      setConnErr(e?.message ?? 'Failed to start session');
      setCallState('idle');
    }
  };

  const endCallAndSave = useCallback(async () => {
    if (isProcessingEndRef.current || callState === 'ending' || callState === 'ended') return;

    isProcessingEndRef.current = true;
    setCallState('ending');

    try {
      if (status === 'connected') {
        await endSession(); // stop audio stream first
      }

      if (callBeganRef.current && conversationMessages.length > 0) {
        const durationSeconds = Math.max(1, Math.round((Date.now() - callBeganRef.current) / 1000));
        const transcript = buildTranscript(conversationMessages);

        try {
          await callService.logCallUsage(profileId, durationSeconds, transcript);
          setTermination(`Session saved. Duration: ${durationSeconds}s.`);
        } catch (logErr: any) {
          console.error('Failed to log call usage:', logErr);
          setTermination(`Call ended but logging failed: ${logErr?.message ?? 'unknown error'}`);
        }
      } else {
        setTermination('Call ended.');
      }
    } catch (stopErr: any) {
      console.error('Error while ending session:', stopErr);
      setTermination(`End error: ${stopErr?.message ?? 'unknown error'}`);
    } finally {
      setTimeout(() => {
        setCallState('ended');
        isProcessingEndRef.current = false;
        onClose();
        setCallState('idle');
        setConversationMessages([]);
        setConnErr(null);
        setTermination(null);
        callBeganRef.current = null;
      }, 1800);
    }
  }, [callState, status, endSession, conversationMessages, buildTranscript, profileId, onClose]);

  const forceClose = useCallback(async () => {
    isProcessingEndRef.current = true;
    try {
      if (status === 'connected') await endSession();
    } catch (e) {
      /* ignore */
    }
    onClose();
    setCallState('idle');
    setConversationMessages([]);
    setConnErr(null);
    setTermination(null);
    callBeganRef.current = null;
    isProcessingEndRef.current = false;
  }, [endSession, onClose, status]);

  const handleHeaderClose = useCallback(() => {
    if (callState === 'connected' || callState === 'ending') {
      const shouldClose = window.confirm(
        "You're in a live call. Close without saving? This will end the session immediately."
      );
      if (shouldClose) forceClose();
      return;
    }
    onClose();
  }, [callState, forceClose, onClose]);

  if (!isOpen) return null;

  const nameInputBody = (
    <div className="text-center">
      <User className="w-10 h-10 text-muted-foreground mx-auto mb-3" />
      <p className="text-sm font-semibold mb-2 text-foreground">What should Iris call you?</p>
      <div className="flex items-center gap-2">
        <input
          type="text"
          value={nameInputValue}
          onChange={(e) => setNameInputValue(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && nameInputValue.trim() && (() => {
            const newName = nameInputValue.trim();
            localStorage.setItem('userName', newName);
            setUserName(newName);
            setShowNameInput(false);
          })()}
          placeholder="Enter your first name..."
          className="flex-grow px-3 py-2 bg-input border border-border rounded-xl text-foreground placeholder-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent"
        />
        <button
          onClick={() => {
            if (!nameInputValue.trim()) return;
            const newName = nameInputValue.trim();
            localStorage.setItem('userName', newName);
            setUserName(newName);
            setShowNameInput(false);
          }}
          disabled={!nameInputValue.trim()}
          className="p-2 bg-primary text-primary-foreground rounded-xl disabled:opacity-50 hover:bg-primary/90 transition-colors"
        >
          <ArrowRight className="w-5 h-5" />
        </button>
      </div>
    </div>
  );

  const getStatusContent = () => {
    if (callState === 'ending') {
      return (
        <div className="flex items-center text-yellow-600">
          <Loader className="animate-spin mr-2" /> Ending call and saving...
        </div>
      );
    }
    if (callState === 'connecting' || status === 'connecting') {
      return (
        <div className="flex items-center text-blue-600">
          <Loader className="animate-spin mr-2" /> Connecting...
        </div>
      );
    }
    if (connErr) {
      return (
        <div className="flex items-center text-red-500">
          <AlertTriangle className="mr-2" /> {connErr}
        </div>
      );
    }
    if (termination) {
      return <div className="text-green-600">{termination}</div>;
    }
    if (callState === 'connected' || status === 'connected') {
      return (
        <div className="text-green-500">
          Connected — {isSpeaking ? 'Assistant speaking…' : 'Listening…'}
        </div>
      );
    }
    return <div>Ready to start your call with your data analyst Iris.</div>;
  };

  const renderBody = () => {
    if (showNameInput) return nameInputBody;

    if (callState === 'idle' || callState === 'connecting') {
      return (
        <div className="text-center p-6">
          <h2 className="text-xl font-bold mb-3">Iris AI Assistant</h2>
          <p className="text-muted-foreground mb-6">
            Start a voice session with Iris. Make sure your microphone is allowed.
          </p>
          <button
            onClick={startCall}
            disabled={callState === 'connecting' || status === 'connecting'}
            className="px-6 py-3 bg-primary text-primary-foreground rounded-full flex items-center gap-2 mx-auto disabled:opacity-50 hover:bg-primary/90 transition-colors"
          >
            {callState === 'connecting' || status === 'connecting' ? (
              <>
                <Loader className="w-5 h-5 animate-spin" /> Starting…
              </>
            ) : (
              <>
                <Phone className="w-5 h-5" /> Call Iris
              </>
            )}
          </button>

          {connErr && (
            <div className="mt-4 p-3 bg-red-50 border border-red-200 rounded text-red-700 text-sm">
              {connErr}
            </div>
          )}
          {termination && (
            <div className="mt-4 p-3 bg-green-50 border border-green-200 rounded text-green-700 text-sm">
              {termination}
            </div>
          )}
        </div>
      );
    }

    return (
      <>
        <div className="flex-grow overflow-y-auto max-h-[360px] p-2">
          {conversationMessages.length === 0 ? (
            <div className="text-center text-muted-foreground py-10">
              <Mic className={isSpeaking ? 'w-12 h-12 mx-auto mb-4 text-green-500 animate-pulse' : 'w-12 h-12 mx-auto mb-4 text-gray-400'} />
              <p>{isSpeaking ? 'Assistant is speaking…' : 'Listening for your voice…'}</p>
            </div>
          ) : (
            <div className="space-y-3">
              {conversationMessages.map((msg, idx) => (
                <div key={idx} className={`flex ${msg.source === 'user' ? 'justify-end' : 'justify-start'}`}>
                  <div
                    className={`p-3 rounded-lg max-w-xs lg:max-w-md ${
                      msg.source === 'user'
                        ? 'bg-blue-500 text-white'
                        : 'bg-gray-200 dark:bg-gray-700 text-gray-900 dark:text-gray-100'
                    }`}
                  >
                    <p className="text-[11px] opacity-75 mb-1">
                      {msg.source === 'user' ? 'You' : 'Iris'} — {msg.timestamp}
                    </p>
                    <p className="text-sm">{msg.message}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="p-4 border-t">
          <div className="flex gap-2">
            <button
              onClick={endCallAndSave}
              disabled={callState === 'ending'}
              className="flex-1 py-2 rounded-lg bg-destructive text-destructive-foreground hover:bg-destructive/90 transition-colors flex items-center justify-center gap-2"
            >
              {callState === 'ending' ? (
                <>
                  <Loader className="animate-spin w-4 h-4" /> Ending…
                </>
              ) : (
                <>
                  <PhoneOff className="w-4 h-4" /> End & Save Session
                </>
              )}
            </button>
            <button
              onClick={forceClose}
              disabled={callState === 'ending'}
              className="px-3 py-2 rounded-lg border border-border text-foreground hover:bg-muted transition-colors"
            >
              Close
            </button>
          </div>
        </div>
      </>
    );
  };

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50">
      <div className="bg-card border border-border rounded-2xl shadow-xl w-full max-w-xl h-[85vh] flex flex-col">
        <div className="flex justify-between items-center p-4 border-b">
          <div>
            <h3 className="font-semibold text-foreground">Iris - Data Analyst</h3>
            <div className="text-xs mt-1 text-muted-foreground">{getStatusContent()}</div>
          </div>
          <button
            onClick={handleHeaderClose}
            className="text-muted-foreground hover:text-destructive transition-colors"
            disabled={callState === 'ending'}
            aria-label="Close"
          >
            <X className="w-6 h-6" />
          </button>
        </div>

        <div className="flex-1 flex flex-col">{renderBody()}</div>
      </div>
    </div>
  );
};
