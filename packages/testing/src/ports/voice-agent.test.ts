// The VOICE_AGENT stand-in keeps the rules of its port (Equator PR-EQ-1008; ADR-0025; R1-D-794).
import { defineContractSuite } from "../contract.js";
import { FakeVoiceAgent, voiceAgentContractCases } from "./voice-agent.js";

const voice = new FakeVoiceAgent();
defineContractSuite("VOICE_AGENT", () => voice, voiceAgentContractCases(voice));
