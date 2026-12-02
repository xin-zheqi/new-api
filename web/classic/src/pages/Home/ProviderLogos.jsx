/*
Copyright (C) 2025 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import React from 'react';
import Moonshot from '@lobehub/icons/es/Moonshot/components/Mono';
import OpenAI from '@lobehub/icons/es/OpenAI/components/Mono';
import XAI from '@lobehub/icons/es/XAI/components/Mono';
import Zhipu from '@lobehub/icons/es/Zhipu/components/Color';
import Volcengine from '@lobehub/icons/es/Volcengine/components/Color';
import Cohere from '@lobehub/icons/es/Cohere/components/Color';
import Claude from '@lobehub/icons/es/Claude/components/Color';
import Gemini from '@lobehub/icons/es/Gemini/components/Color';
import Suno from '@lobehub/icons/es/Suno/components/Mono';
import Minimax from '@lobehub/icons/es/Minimax/components/Color';
import Wenxin from '@lobehub/icons/es/Wenxin/components/Color';
import Spark from '@lobehub/icons/es/Spark/components/Color';
import Qingyan from '@lobehub/icons/es/Qingyan/components/Color';
import DeepSeek from '@lobehub/icons/es/DeepSeek/components/Color';
import Qwen from '@lobehub/icons/es/Qwen/components/Color';
import Midjourney from '@lobehub/icons/es/Midjourney/components/Mono';
import Grok from '@lobehub/icons/es/Grok/components/Mono';
import AzureAI from '@lobehub/icons/es/AzureAI/components/Color';
import Hunyuan from '@lobehub/icons/es/Hunyuan/components/Color';
import Xinference from '@lobehub/icons/es/Xinference/components/Color';

const logos = [
  ['Moonshot', Moonshot],
  ['OpenAI', OpenAI],
  ['XAI', XAI],
  ['Zhipu', Zhipu],
  ['Volcengine', Volcengine],
  ['Cohere', Cohere],
  ['Claude', Claude],
  ['Gemini', Gemini],
  ['Suno', Suno],
  ['Minimax', Minimax],
  ['Wenxin', Wenxin],
  ['Spark', Spark],
  ['Qingyan', Qingyan],
  ['DeepSeek', DeepSeek],
  ['Qwen', Qwen],
  ['Midjourney', Midjourney],
  ['Grok', Grok],
  ['AzureAI', AzureAI],
  ['Hunyuan', Hunyuan],
  ['Xinference', Xinference],
];

export default function ProviderLogos({ slotClassName }) {
  return logos.map(([name, Logo]) => (
    <div key={name} className={slotClassName}>
      <Logo size={40} />
    </div>
  ));
}
